/**
 * Lockhart Build 3 — unit tests for the haptics engine.
 * The plan's conflict checks, verified as tests.
 * Run with: bun test
 */
import { describe, test, expect } from 'bun:test';
import { HapticsEngine } from './haptics-engine';

function makeEngine(strength = 70) {
    const played: number[][] = [];
    let now = 1000;
    const timers = new Map<number, () => void>();
    let nextTimer = 1;
    const engine = new HapticsEngine(
        pattern => played.push([...pattern]),
        () => now,
        {
            setInterval: (fn) => {
                const id = nextTimer++;
                timers.set(id, fn);
                return id;
            },
            clearInterval: (id) => {
                timers.delete(id);
            },
        },
    );
    engine.strength = strength;
    return {
        engine,
        played,
        advance: (ms: number) => { now += ms; },
        fireTimers: () => { for (const fn of [...timers.values()]) fn(); },
        timerCount: () => timers.size,
    };
}

// Strength 70 -> factor 0.4 + 0.6*0.7 = 0.82
const scaled = (ms: number) => Math.max(1, Math.round(ms * 0.82));

describe('haptics-engine', () => {
    test('A presses P3, B presses P2, X/Y share P4', () => {
        const { engine, played, advance } = makeEngine();
        engine.pressButton('a');
        expect(played).toEqual([[scaled(18)]]);
        advance(100);
        engine.pressButton('b');
        expect(played[1]).toEqual([scaled(12)]);
        advance(100);
        engine.pressButton('x');
        advance(100);
        engine.pressButton('y');
        expect(played[2]).toEqual([scaled(14)]);
        expect(played[3]).toEqual([scaled(14)]);
    });

    test('tap buttons get NO release haptic', () => {
        const { engine, played, advance } = makeEngine();
        engine.pressButton('a');
        advance(100);
        engine.releaseButton('a');
        engine.releaseButton('b');
        expect(played.length).toBe(1);
    });

    test('LT press clicks then hold-buzzes; release stops the buzz and ticks softly', () => {
        const { engine, played, advance, fireTimers, timerCount } = makeEngine();
        engine.pressButton('lt');
        expect(played[0]).toEqual([scaled(12)]);
        expect(timerCount()).toBe(1);

        advance(100);
        fireTimers();
        // One hold-buzz tick: [40, 20] scaled.
        expect(played[1]).toEqual([scaled(40), scaled(20)]);

        // Both triggers held = ONE buzz channel, not two.
        engine.pressButton('rt');
        expect(timerCount()).toBe(1);
        advance(100);
        engine.releaseButton('lt');
        expect(timerCount()).toBe(1); // RT still held
        advance(100);
        engine.releaseButton('rt');
        expect(timerCount()).toBe(0);
        // Release tick: soft P1 (half of 8ms, scaled).
        expect(played[played.length - 1]).toEqual([scaled(4)]);
    });

    test('simultaneous presses within 20ms coalesce to the stronger one', () => {
        const { engine, played } = makeEngine();
        engine.pressButton('b'); // P2 = 12ms
        engine.pressButton('a'); // P3 = 18ms, stronger -> replaces
        expect(played.length).toBe(2);
        expect(played[1]).toEqual([scaled(18)]);

        // Weaker press inside the window is dropped.
        const { engine: e2, played: p2 } = makeEngine();
        e2.pressButton('a');
        e2.pressButton('b'); // 12ms < 18ms -> dropped
        expect(p2.length).toBe(1);
    });

    test('D-pad roll ticks on every direction change, never on hold', () => {
        const { engine, played, advance } = makeEngine();
        engine.dpadPress('up');
        expect(played.length).toBe(1);
        advance(100);
        engine.dpadPress('up'); // held: no repeat
        expect(played.length).toBe(1);
        advance(100);
        engine.dpadPress('upRight'); // diagonal change: ticks once
        expect(played.length).toBe(2);
        advance(100);
        engine.dpadPress('right'); // change: ticks
        expect(played.length).toBe(3);
        engine.dpadRelease();
        advance(100);
        engine.dpadPress('right'); // fresh press after lift: ticks
        expect(played.length).toBe(4);
    });

    test('stick ticks at the edge and on >45 degree changes, soft-ticks on return', () => {
        const { engine, played, advance } = makeEngine();
        engine.stickMove('left', 0.5, 0); // inside, no edge: silent
        expect(played.length).toBe(0);
        advance(100);
        engine.stickMove('left', 0.95, 0); // edge: tick
        expect(played.length).toBe(1);
        advance(100);
        engine.stickMove('left', 0.95, 0.1); // tiny angle change: silent
        expect(played.length).toBe(1);
        advance(100);
        engine.stickMove('left', 0, 0.95); // 90 degree change: tick
        expect(played.length).toBe(2);
        advance(100);
        engine.stickMove('left', 0, 0); // return to centre: soft tick
        expect(played.length).toBe(3);
        expect(played[2]).toEqual([scaled(4)]);
    });

    test('Guide opens with P6 and closes with a soft tick', () => {
        const { engine, played, advance } = makeEngine();
        engine.pressButton('guide');
        expect(played[0]).toEqual([12, 6, 18, 6, 24].map(scaled));
        advance(100);
        engine.pressButton('guide'); // close
        expect(played[1]).toEqual([scaled(4)]);
    });

    test('button haptics interrupt rumble for 40ms, then it resumes', () => {
        const { engine, advance } = makeEngine();
        expect(engine.shouldPlayRumble()).toBe(true);
        engine.pressButton('a');
        expect(engine.shouldPlayRumble()).toBe(false);
        advance(39);
        expect(engine.shouldPlayRumble()).toBe(false);
        advance(1);
        expect(engine.shouldPlayRumble()).toBe(true);
    });

    test('rumble is capped at 60% of the strength slider', () => {
        const { engine } = makeEngine(70);
        expect(engine.rumbleCapFactor()).toBeCloseTo(0.6 * 0.82, 10);
        const { engine: full } = makeEngine(100);
        expect(full.rumbleCapFactor()).toBeCloseTo(0.6, 10);
    });

    test('master off or strength 0 silences everything', () => {
        const { engine, played } = makeEngine(0);
        engine.pressButton('a');
        engine.dpadPress('up');
        expect(played.length).toBe(0);
        expect(engine.shouldPlayRumble()).toBe(false);

        const { engine: off, played: p2 } = makeEngine(70);
        off.enabled = false;
        off.pressButton('a');
        expect(p2.length).toBe(0);
        expect(off.shouldPlayRumble()).toBe(false);
    });

    test('stopAll clears hold buzz and stick/D-pad state', () => {
        const { engine, played, advance, timerCount } = makeEngine();
        engine.pressButton('lt');
        engine.dpadPress('up');
        engine.stickMove('left', 0.95, 0);
        expect(timerCount()).toBe(1);
        engine.stopAll();
        expect(timerCount()).toBe(0);
        advance(100);
        // Fresh D-pad press after stopAll ticks again (state cleared).
        engine.dpadPress('up');
        expect(played[played.length - 1]).toEqual([scaled(8)]);
    });
});
