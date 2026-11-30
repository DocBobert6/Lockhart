/**
 * Haptics engine (Build 3) — the full locked plan from
 * HAPTICS_PLAN.md, dependency-free and unit-tested with
 * `bun test`. No imports: the browser driver and the vibration
 * manager wire it to the real navigator.vibrate / prefs.
 *
 * The 6 effects (durations in ms, scaled by strength):
 *   P1 Light Tick   [8]              — directional
 *   P2 Thin Click   [12]             — secondary tap
 *   P3 Firm Click   [18]             — primary press-in
 *   P4 Medium Click [14]             — face-button middle
 *   P5 Hold Buzz    [40, 20] looping — triggers only, one channel
 *   P6 Envelope     [12, 6, 18, 6, 24] — Guide only
 *
 * Rules enforced here:
 *   - One press = one haptic. No control fires two press effects.
 *   - Press confirms; release confirms ONLY for hold controls
 *     (LT/RT, sticks returning to centre, Guide close). Tap
 *     buttons get NO release haptic.
 *   - No repeat while held: D-pad roll ticks only on direction
 *     change; sticks tick only at the edge or on a >45° change.
 *   - Simultaneous presses within 20ms coalesce: the stronger
 *     pattern wins, the weaker is dropped (navigator.vibrate
 *     cancels the running pattern, so a stronger press replaces
 *     it; a weaker one is skipped).
 *   - Game rumble never stacks with button haptics: every button
 *     play sets a 40ms rumble pause, and the hold buzz extends
 *     the pause while a trigger is held. Rumble is capped at 60%
 *     of the strength slider.
 */

export type HapticsButtonKey =
    | 'a' | 'b' | 'x' | 'y'
    | 'lb' | 'rb' | 'lt' | 'rt'
    | 'menu' | 'view' | 'guide'
    | 'l3' | 'r3';

export type DpadDirection =
    | 'up' | 'down' | 'left' | 'right'
    | 'upLeft' | 'upRight' | 'downLeft' | 'downRight';

export type StickId = 'left' | 'right';

export type HapticsBackend = (pattern: number[]) => void;
export type HapticsClock = () => number;
export type HapticsTimers = {
    setInterval: (fn: () => void, ms: number) => any;
    clearInterval: (id: any) => void;
};

const COALESCE_WINDOW_MS = 20;
const RUMBLE_INTERRUPT_MS = 40;
const RUMBLE_CAP = 0.6;
const HOLD_BUZZ_PATTERN = [40, 20];
const HOLD_BUZZ_TICK_MS = 60;

const PRESS_EFFECTS: Record<HapticsButtonKey, number[]> = {
    a: [18],          // P3 Firm Click
    b: [12],          // P2 Thin Click
    x: [14],          // P4 Medium Click
    y: [14],          // P4 — shares with X (face-button pair)
    lb: [12],         // P2 — shares with B (secondary shoulder)
    rb: [12],         // P2
    lt: [12],         // P2 + P5 Hold Buzz while held
    rt: [12],         // P2 + P5
    menu: [12],       // P2 — shares with View (system pair)
    view: [12],       // P2
    guide: [12, 6, 18, 6, 24], // P6 Envelope Unlock
    l3: [18],         // P3 — shares with A (firm press-in)
    r3: [18],         // P3
};

const SOFT_RELEASE = [4]; // soft P1, half amplitude

type StickState = {
    active: boolean,
    atEdge: boolean,
    lastAngle: number | null,
};

export class HapticsEngine {
    private static instance: HapticsEngine | null = null;

    static getInstance(): HapticsEngine {
        return HapticsEngine.instance ?? (HapticsEngine.instance = new HapticsEngine());
    }

    /** Master switch (ON by default) and strength 0..100 (default 70). */
    enabled = true;
    strength = 70;
    /** Game rumble passthrough (ON by default). */
    rumbleEnabled = true;

    private backend: HapticsBackend;
    private clock: HapticsClock;
    private timers: HapticsTimers;

    private lastPlayAt = -1e9;
    private lastTotal = 0;
    private rumblePausedUntil = -1e9;

    /**
     * Build 3.1 probe hook: called with every pattern the engine
     * plays (after scaling/coalescing). The haptics driver sets
     * this to count engine plays for the on-device probe readout.
     * Unset by default — no behaviour change.
     */
    public onPlay?: (pattern: number[]) => void;

    private currentDpad: DpadDirection | null = null;
    private sticks: Record<StickId, StickState> = {
        left: { active: false, atEdge: false, lastAngle: null },
        right: { active: false, atEdge: false, lastAngle: null },
    };
    private guideOpen = false;
    private holdCount = 0;
    private holdTimer: any = null;

    constructor(
        backend: HapticsBackend = (pattern) => {
            if (typeof navigator !== 'undefined' && navigator.vibrate) {
                navigator.vibrate(pattern);
            }
        },
        clock: HapticsClock = () => Date.now(),
        timers: HapticsTimers = {
            setInterval: (fn, ms) => setInterval(fn, ms),
            clearInterval: (id) => clearInterval(id),
        },
    ) {
        this.backend = backend;
        this.clock = clock;
        this.timers = timers;
    }

    /** 0 when off, else 0.4..1.0 — durations never vanish entirely. */
    strengthFactor(): number {
        if (!this.enabled || this.strength <= 0) {
            return 0;
        }
        return 0.4 + 0.6 * (this.strength / 100);
    }

    /** Rumble amplitude multiplier: capped at 60% of the slider. */
    rumbleCapFactor(): number {
        return RUMBLE_CAP * this.strengthFactor();
    }

    /** False for 40ms after any button haptic (and while a trigger is held). */
    shouldPlayRumble(): boolean {
        return this.rumbleEnabled
            && this.strengthFactor() > 0
            && this.clock() >= this.rumblePausedUntil;
    }

    private scale(pattern: number[]): number[] {
        const factor = this.strengthFactor();
        if (factor <= 0) {
            return [];
        }
        return pattern.map(ms => Math.max(1, Math.round(ms * factor)));
    }

    private total(pattern: number[]): number {
        return pattern.reduce((a, b) => a + b, 0);
    }

    /** The single output path: scales, coalesces, interrupts rumble. */
    play(pattern: number[]) {
        const scaled = this.scale(pattern);
        if (scaled.length === 0) {
            return;
        }
        const now = this.clock();
        const total = this.total(scaled);
        // Simultaneous presses coalesce: within 20ms, only the
        // stronger pattern plays.
        if (now - this.lastPlayAt < COALESCE_WINDOW_MS && total <= this.lastTotal) {
            return;
        }
        this.lastPlayAt = now;
        this.lastTotal = total;
        this.rumblePausedUntil = now + RUMBLE_INTERRUPT_MS;
        this.backend(scaled);
        this.onPlay?.(scaled);
    }

    pressButton(key: HapticsButtonKey) {
        if (key === 'guide') {
            if (!this.guideOpen) {
                this.guideOpen = true;
                this.play(PRESS_EFFECTS.guide);
            } else {
                // Guide close: soft P1 (same release family as
                // triggers/sticks).
                this.guideOpen = false;
                this.play(SOFT_RELEASE);
            }
            return;
        }
        if (key === 'lt' || key === 'rt') {
            this.play(PRESS_EFFECTS[key]);
            this.holdStart();
            return;
        }
        this.play(PRESS_EFFECTS[key]);
    }

    releaseButton(key: HapticsButtonKey) {
        // Tap buttons: NO release haptic. Only hold controls
        // confirm let-go.
        if (key === 'lt' || key === 'rt') {
            this.holdStop();
            this.play(SOFT_RELEASE);
        }
    }

    /** Tick on EVERY direction change (including diagonals). No repeat while held. */
    dpadPress(direction: DpadDirection) {
        if (direction === this.currentDpad) {
            return;
        }
        this.currentDpad = direction;
        this.play([8]); // P1 Light Tick
    }

    dpadRelease() {
        this.currentDpad = null;
    }

    /**
     * Stick movement. Ticks only at the edge (magnitude >= 0.9)
     * or when direction changes by more than 45°. Returning to
     * centre gives the soft P1. Small movements do not tick.
     */
    stickMove(stick: StickId, x: number, y: number) {
        const state = this.sticks[stick];
        const magnitude = Math.hypot(x, y);

        if (magnitude < 0.2) {
            if (state.active) {
                state.active = false;
                state.atEdge = false;
                state.lastAngle = null;
                this.play(SOFT_RELEASE);
            }
            return;
        }

        const angle = Math.atan2(y, x) * 180 / Math.PI;
        let tick = false;

        if (!state.atEdge && magnitude >= 0.9) {
            state.atEdge = true;
            tick = true;
        } else if (state.atEdge && magnitude < 0.9) {
            state.atEdge = false;
        }

        if (state.lastAngle !== null) {
            let diff = Math.abs(angle - state.lastAngle);
            if (diff > 180) {
                diff = 360 - diff;
            }
            if (diff > 45) {
                tick = true;
            }
        }

        state.active = true;
        state.lastAngle = angle;
        if (tick) {
            this.play([8]); // P1 Light Tick
        }
    }

    /** Explicit stick release (touch end): soft P1 if it was active. */
    stickRelease(stick: StickId) {
        const state = this.sticks[stick];
        if (state.active) {
            state.active = false;
            state.atEdge = false;
            state.lastAngle = null;
            this.play(SOFT_RELEASE);
        }
    }

    /** One hold-buzz channel for both triggers — never stacked. */
    private holdStart() {
        this.holdCount++;
        if (this.holdCount !== 1 || this.holdTimer !== null) {
            return;
        }
        this.holdTimer = this.timers.setInterval(() => {
            // While a trigger is held, rumble stays paused.
            this.rumblePausedUntil = this.clock() + HOLD_BUZZ_TICK_MS;
            const scaled = this.scale(HOLD_BUZZ_PATTERN);
            if (scaled.length > 0) {
                this.backend(scaled);
            }
        }, HOLD_BUZZ_TICK_MS);
    }

    private holdStop() {
        this.holdCount = Math.max(0, this.holdCount - 1);
        if (this.holdCount === 0 && this.holdTimer !== null) {
            this.timers.clearInterval(this.holdTimer);
            this.holdTimer = null;
            this.backend([0]);
        }
    }

    /** Stop everything: hold buzz, D-pad/stick state, Guide state. */
    stopAll() {
        if (this.holdTimer !== null) {
            this.timers.clearInterval(this.holdTimer);
            this.holdTimer = null;
        }
        this.holdCount = 0;
        this.currentDpad = null;
        this.guideOpen = false;
        for (const stick of ['left', 'right'] as StickId[]) {
            this.sticks[stick] = { active: false, atEdge: false, lastAngle: null };
        }
        if (this.strengthFactor() > 0) {
            this.backend([0]);
        }
    }
}
