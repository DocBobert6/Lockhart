/**
 * Lockhart Build 3.1 — haptics input feed.
 * Pure state-diffing over a gamepad-like object, unit-tested with
 * `bun test`. No DOM, no navigator, no prefs.
 *
 * Build 3's driver polled navigator.getGamepads(), but Microsoft's
 * client sends touch input through its own streaming input channel
 * — touch presses never materialise as a browser gamepad entry, so
 * the poller heard nothing and the buttons stayed silent (proved
 * by Robert's phone, Test 2). The new driver feeds the gamepad the
 * client's own pollGamepads loop is already holding (touch
 * controls included) into this same diffing logic, via the
 * poll-gamepad patch. The old navigator poller is kept only as a
 * fallback for gamepads the client's loop does not poll.
 *
 * This module only diffs; HapticsDriver owns the gates (touch
 * mode, stream playing, engine master) and the gamepad filter
 * (MKB virtual pad + physical pads excluded).
 */
import { HapticsEngine, type HapticsButtonKey, type DpadDirection } from "@modules/haptics-engine";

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

export type FeedGamepadLike = {
    index: number;
    buttons: ReadonlyArray<{ pressed?: boolean } | null | undefined>;
    axes: ReadonlyArray<number>;
};

export class HapticsFeed {
    private prevButtons = new Map<number, boolean[]>();
    private prevDpad = new Map<number, DpadDirection | null>();

    constructor(private engine: HapticsEngine) {}

    /**
     * Feed one poll of one gamepad. Returns the number of
     * input edges seen (button press/release transitions +
     * D-pad direction changes) — the probe counter.
     */
    feed(gamepad: FeedGamepadLike): number {
        let edges = 0;
        const prev = this.prevButtons.get(gamepad.index) ?? [];
        const buttons = gamepad.buttons;

        for (const [index, key] of Object.entries(BUTTON_MAP)) {
            const i = Number(index);
            const pressed = !!buttons[i]?.pressed;
            if (pressed && !prev[i]) {
                this.engine.pressButton(key);
                edges++;
            } else if (!pressed && prev[i]) {
                this.engine.releaseButton(key);
                edges++;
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

        if (direction !== (this.prevDpad.has(gamepad.index) ? this.prevDpad.get(gamepad.index) : null)) {
            this.prevDpad.set(gamepad.index, direction);
            if (direction) {
                this.engine.dpadPress(direction);
            } else {
                this.engine.dpadRelease();
            }
            edges++;
        }

        // Sticks: axes 0/1 left, 2/3 right.
        const axes = gamepad.axes;
        this.engine.stickMove('left', axes[0] ?? 0, axes[1] ?? 0);
        this.engine.stickMove('right', axes[2] ?? 0, axes[3] ?? 0);

        return edges;
    }

    reset() {
        this.prevButtons.clear();
        this.prevDpad.clear();
    }
}
