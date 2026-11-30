/**
 * Haptics driver (Build 3) — polls the Gamepad API while a
 * stream is playing and feeds button/axis changes into the
 * HapticsEngine.
 *
 * HONEST LIMIT, verified from the script source: the script
 * already reads navigator.getGamepads() (mkb-handler patches it,
 * src/utils/gamepad.ts uses it), and a VIRTUAL_GAMEPAD_ID
 * exists — but whether Microsoft's client surfaces its on-screen
 * touch input as a gamepad in this API is NOT provable in the
 * sandbox. The driver therefore only fires for a gamepad that is
 * connected, is NOT a physical gamepad (Chrome reports physical
 * pads with "Vendor: xxxx Product: yyyy" in the id), and is NOT
 * the MKB virtual gamepad. If the touch input never surfaces
 * there, the driver never fires — and the button haptics stay
 * silent. That is the one thing Robert has to feel on his phone:
 * if the buttons don't buzz, the touch input isn't in the API
 * and a different driver (patching the client's touch-input path)
 * is needed instead.
 *
 * Gates: touch mode != OFF, stream playing, engine master on.
 * Prefs are re-read from the global settings every ~30 frames so
 * a mid-game toggle takes effect without restarting the stream.
 */
import { HapticsEngine, type HapticsButtonKey, type DpadDirection } from "@modules/haptics-engine";
import { GlobalPref, StreamPref } from "@/enums/pref-keys";
import { getGlobalPref, getStreamPref } from "@/utils/pref-utils";
import { DeviceVibrationMode, TouchControllerMode } from "@/enums/pref-values";
import { STATES } from "@utils/global";
import { VIRTUAL_GAMEPAD_ID } from "@modules/mkb/mkb-handler";
import { BxLogger } from "@utils/bx-logger";

const LOG_TAG = 'HapticsDriver';

/** Standard gamepad button indices (W3C mapping). */
const BUTTON_MAP: Record<number, HapticsButtonKey> = {
    0: 'a',
    1: 'b',
    2: 'x',
    3: 'y',
    4: 'lb',
    5: 'rb',
    6: 'lt',
    7: 'rt',
    8: 'view',
    9: 'menu',
    10: 'l3',
    11: 'r3',
    16: 'guide',
};

/** Chrome reports physical pads with Vendor/Product in the id. */
const PHYSICAL_ID_PATTERN = /Vendor: [0-9a-f]{4} Product: [0-9a-f]{4}/i;

export class HapticsDriver {
    private static instance: HapticsDriver | null = null;
    public static getInstance(): HapticsDriver {
        return HapticsDriver.instance ?? (HapticsDriver.instance = new HapticsDriver());
    }

    private rafId: number | null = null;
    private frameCount = 0;
    /** gamepad index -> previous button pressed states. */
    private prevButtons = new Map<number, boolean[]>();
    /** gamepad index -> previous D-pad direction. */
    private prevDpad = new Map<number, DpadDirection | null>();

    private constructor() {}

    start() {
        if (this.rafId !== null) {
            return;
        }
        this.syncPrefs();
        BxLogger.info(LOG_TAG, 'start()');
        const loop = () => {
            this.frameCount++;
            if (this.frameCount % 30 === 0) {
                this.syncPrefs();
            }
            this.poll();
            this.rafId = requestAnimationFrame(loop);
        };
        this.rafId = requestAnimationFrame(loop);
    }

    stop() {
        if (this.rafId !== null) {
            cancelAnimationFrame(this.rafId);
            this.rafId = null;
        }
        this.prevButtons.clear();
        this.prevDpad.clear();
        HapticsEngine.getInstance().stopAll();
        BxLogger.info(LOG_TAG, 'stop()');
    }

    private syncPrefs() {
        const engine = HapticsEngine.getInstance();
        engine.enabled = !!getGlobalPref(GlobalPref.HAPTICS_ENABLED);
        const strength = getGlobalPref(GlobalPref.HAPTICS_STRENGTH);
        engine.strength = typeof strength === 'number' ? strength : 70;
        engine.rumbleEnabled = getStreamPref(StreamPref.DEVICE_VIBRATION_MODE) !== DeviceVibrationMode.OFF;
    }

    private isTouchGamepad(gamepad: Gamepad): boolean {
        if (gamepad.id === VIRTUAL_GAMEPAD_ID) {
            return false; // MKB virtual gamepad, not touch input
        }
        if (PHYSICAL_ID_PATTERN.test(gamepad.id)) {
            return false; // a real controller — its own rumble applies
        }
        return true;
    }

    private poll() {
        if (getGlobalPref(GlobalPref.TOUCH_CONTROLLER_MODE) === TouchControllerMode.OFF) {
            return;
        }
        if (!STATES.isPlaying) {
            return;
        }

        const engine = HapticsEngine.getInstance();
        if (!engine.enabled) {
            return;
        }

        let gamepads: (Gamepad | null)[];
        try {
            gamepads = navigator.getGamepads();
        } catch (e) {
            return;
        }

        for (const gamepad of gamepads) {
            if (!gamepad || !gamepad.connected || !this.isTouchGamepad(gamepad)) {
                continue;
            }
            this.pollGamepad(gamepad);
        }
    }

    private pollGamepad(gamepad: Gamepad) {
        const engine = HapticsEngine.getInstance();
        const prev = this.prevButtons.get(gamepad.index) ?? [];
        const buttons = gamepad.buttons;

        for (const [index, key] of Object.entries(BUTTON_MAP)) {
            const i = Number(index);
            const pressed = !!buttons[i]?.pressed;
            if (pressed && !prev[i]) {
                engine.pressButton(key);
            } else if (!pressed && prev[i]) {
                engine.releaseButton(key);
            }
            prev[i] = pressed;
        }
        this.prevButtons.set(gamepad.index, prev);

        // D-pad: buttons 12-15, combined for diagonals.
        const up = !!buttons[12]?.pressed;
        const down = !!buttons[13]?.pressed;
        const left = !!buttons[14]?.pressed;
        const right = !!buttons[15]?.pressed;
        let direction: DpadDirection | null = null;
        if (up && left) direction = 'upLeft';
        else if (up && right) direction = 'upRight';
        else if (down && left) direction = 'downLeft';
        else if (down && right) direction = 'downRight';
        else if (up) direction = 'up';
        else if (down) direction = 'down';
        else if (left) direction = 'left';
        else if (right) direction = 'right';

        if (direction !== this.prevDpad.get(gamepad.index)) {
            this.prevDpad.set(gamepad.index, direction);
            if (direction) {
                engine.dpadPress(direction);
            } else {
                engine.dpadRelease();
            }
        }

        // Sticks: axes 0/1 left, 2/3 right.
        const axes = gamepad.axes;
        engine.stickMove('left', axes[0] ?? 0, axes[1] ?? 0);
        engine.stickMove('right', axes[2] ?? 0, axes[3] ?? 0);
    }
}
