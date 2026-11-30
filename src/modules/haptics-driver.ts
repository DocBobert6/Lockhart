/**
 * Haptics driver (Build 3.1) — feeds the gamepad the client's
 * own pollGamepads loop is holding into the HapticsEngine.
 *
 * Build 3 polled navigator.getGamepads(), but Microsoft's client
 * sends touch input through its own streaming input channel —
 * touch presses never materialise as a browser gamepad entry, so
 * the poller heard nothing and the buttons stayed silent (proved
 * by Robert's phone, Test 2). The primary source is now the
 * poll-gamepad patch, which calls feedGamepad() with the exact
 * gamepad the client is polling (touch controls included). The
 * navigator poller is kept only as a fallback for gamepads the
 * client's loop does not poll. Both sources share one HapticsFeed,
 * so feeding the same pad from both cannot double-fire: the
 * state diff is idempotent.
 *
 * Gates: touch mode != OFF, stream playing, engine master on.
 * Prefs are re-read from the global settings every ~30 frames so
 * a mid-game toggle takes effect without restarting the stream.
 *
 * On-device probe (Build 3.1): getProbe() reports what each
 * source has seen — patch feed calls, rAF cycles, gamepad ids,
 * input edges, engine plays — logged once a second and shown in
 * Settings → Device, so the next device test can tell the input
 * source apart from the vibration backend instead of guessing.
 */
import { HapticsEngine } from "@modules/haptics-engine";
import { HapticsFeed } from "@modules/haptics-feed";
import { GlobalPref, StreamPref } from "@/enums/pref-keys";
import { getGlobalPref, getStreamPref } from "@/utils/pref-utils";
import { DeviceVibrationMode, TouchControllerMode } from "@/enums/pref-values";
import { STATES } from "@utils/global";
import { VIRTUAL_GAMEPAD_ID } from "@modules/mkb/mkb-handler";
import { BxLogger } from "@utils/bx-logger";

const LOG_TAG = 'HapticsDriver';

/** Chrome reports physical pads with Vendor/Product in the id. */
const PHYSICAL_ID_PATTERN = /Vendor: [0-9a-f]{4} Product: [0-9a-f]{4}/i;

export type HapticsProbe = {
    /** Calls from the client's pollGamepads patch (the new source). */
    patchFeedCalls: number;
    /** rAF poll cycles of navigator.getGamepads() (the fallback). */
    rafCycles: number;
    /** Gamepads seen by the fallback poller, by id. */
    rafGamepadIds: string[];
    /** Gamepad ids fed by the patch hook, by id. */
    patchGamepadIds: string[];
    /** Input edges seen (button press/release + D-pad changes). */
    inputEdges: number;
    /** Engine play() calls (backend vibrations actually fired). */
    enginePlays: number;
};

export class HapticsDriver {
    private static instance: HapticsDriver | null = null;
    public static getInstance(): HapticsDriver {
        return HapticsDriver.instance ?? (HapticsDriver.instance = new HapticsDriver());
    }

    private rafId: number | null = null;
    private frameCount = 0;
    private feed = new HapticsFeed(HapticsEngine.getInstance());
    private probe: HapticsProbe = {
        patchFeedCalls: 0,
        rafCycles: 0,
        rafGamepadIds: [],
        patchGamepadIds: [],
        inputEdges: 0,
        enginePlays: 0,
    };

    private constructor() {}

    /** A snapshot of the probe counters (a copy — callers can't mutate it). */
    getProbe(): HapticsProbe {
        return {
            ...this.probe,
            rafGamepadIds: [...this.probe.rafGamepadIds],
            patchGamepadIds: [...this.probe.patchGamepadIds],
        };
    }

    /** One-line probe summary for Settings → Device. */
    getProbeText(): string {
        const p = this.probe;
        const engine = HapticsEngine.getInstance();
        const gamepads = navigator.getGamepads?.() ?? [];
        const live = Array.from(gamepads)
            .filter(g => g?.connected)
            .map(g => g!.id);
        return `master: ${engine.enabled ? 'on' : 'off'} ${engine.strength}%` +
            ` · patch feed: ${p.patchFeedCalls} calls (${p.patchGamepadIds.join(', ') || 'no gamepad yet'})` +
            ` · browser gamepads now: ${live.length ? live.join(', ') : 'none'}` +
            ` · input edges: ${p.inputEdges} · engine plays: ${p.enginePlays}`;
    }

    start() {
        if (this.rafId !== null) {
            return;
        }
        this.syncPrefs();
        HapticsEngine.getInstance().onPlay = () => { this.probe.enginePlays++; };
        BxLogger.info(LOG_TAG, 'start()');
        const loop = () => {
            this.frameCount++;
            if (this.frameCount % 30 === 0) {
                this.syncPrefs();
            }
            if (this.frameCount % 60 === 0) {
                BxLogger.info(LOG_TAG, 'probe ' + JSON.stringify(this.getProbe()));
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
        this.feed.reset();
        HapticsEngine.getInstance().stopAll();
        BxLogger.info(LOG_TAG, 'stop() probe ' + JSON.stringify(this.getProbe()));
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

    /**
     * Feed one gamepad poll into the engine.
     * `source` is 'patch' for the client's pollGamepads hook (the
     * primary source — touch controls included) or 'raf' for the
     * navigator.getGamepads() fallback poller.
     */
    feedGamepad(gamepad: Gamepad, source: 'patch' | 'raf') {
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

        if (!gamepad || !gamepad.connected || !this.isTouchGamepad(gamepad)) {
            return;
        }

        if (source === 'patch') {
            this.probe.patchFeedCalls++;
            if (!this.probe.patchGamepadIds.includes(gamepad.id)) {
                this.probe.patchGamepadIds.push(gamepad.id);
            }
        }
        this.probe.inputEdges += this.feed.feed(gamepad);
    }

    /** Fallback poller: navigator.getGamepads() only. */
    private poll() {
        let gamepads: (Gamepad | null)[];
        try {
            gamepads = navigator.getGamepads();
        } catch (e) {
            return;
        }

        this.probe.rafCycles++;
        for (const gamepad of gamepads) {
            if (!gamepad || !gamepad.connected || !this.isTouchGamepad(gamepad)) {
                continue;
            }
            if (!this.probe.rafGamepadIds.includes(gamepad.id)) {
                this.probe.rafGamepadIds.push(gamepad.id);
            }
            this.feedGamepad(gamepad, 'raf');
        }
    }
}
