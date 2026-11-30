/**
 * Lockhart Build 3.1 — unit tests for the haptics input feed.
 * Pure diffing, no DOM, no stream.
 * Run with: bun test
 *
 * The regression: on Build 3 the only input source was polling
 * navigator.getGamepads(), which never carries the client's touch
 * input — so no feed ever reached the engine. These tests drive
 * the new feed entry point (the gamepad the client's own
 * pollGamepads loop holds) with a synthetic gamepad and prove
 * presses reach the engine. They FAIL on the old code, which had
 * no feed entry point at all.
 */
import { describe, test, expect } from 'bun:test';
import { HapticsEngine } from './haptics-engine';
import { HapticsFeed, type FeedGamepadLike } from './haptics-feed';

function makeFeed(strength = 70) {
    const played: number[][] = [];
    let now = 1000;
    const engine = new HapticsEngine(
        pattern => played.push([...pattern]),
        () => now,
    );
    engine.strength = strength;
    return {
        feed: new HapticsFeed(engine),
        played,
        advance: (ms: number) => { now += ms; },
    };
}

// Strength 70 -> factor 0.4 + 0.6*0.7 = 0.82
const scaled = (ms: number) => Math.max(1, Math.round(ms * 0.82));

function gamepad(pressed: number[], axes: number[] = [0, 0, 0, 0]): FeedGamepadLike {
    const buttons = Array.from({ length: 17 }, (_, i) => ({ pressed: pressed.includes(i) }));
    return { index: 0, buttons, axes };
}

describe('haptics-feed', () => {
    test('A press via the hooked channel reaches the engine (P3)', () => {
        const { feed, played, advance } = makeFeed();
        const edges = feed.feed(gamepad([0]));
        expect(edges).toBe(1);
        expect(played).toEqual([[scaled(18)]]);
        // Same state again: no repeat while held.
        advance(100);
        expect(feed.feed(gamepad([0]))).toBe(0);
        expect(played.length).toBe(1);
        // Release of a tap button: NO release haptic.
        advance(100);
        feed.feed(gamepad([]));
        expect(played.length).toBe(1);
    });

    test('D-pad roll ticks on every direction change, including diagonals', () => {
        const { feed, played, advance } = makeFeed();
        feed.feed(gamepad([12])); // up
        expect(played).toEqual([[scaled(8)]]);
        advance(100);
        feed.feed(gamepad([12, 15])); // up-right
        expect(played.length).toBe(2);
        advance(100);
        feed.feed(gamepad([15])); // right
        expect(played.length).toBe(3);
        // Held on the same direction: no repeat.
        advance(100);
        feed.feed(gamepad([15]));
        expect(played.length).toBe(3);
    });

    test('LT press gives the click and release gives the soft tick', () => {
        const { feed, played, advance } = makeFeed();
        feed.feed(gamepad([6]));
        expect(played[0]).toEqual([scaled(12)]);
        advance(100);
        feed.feed(gamepad([]));
        // Soft P1 release (4ms scaled) — plus the hold-buzz stop,
        // which plays no pattern. Last play is the release tick.
        expect(played[played.length - 1]).toEqual([scaled(4)]);
    });

    test('stick to the edge ticks once; returning to centre ticks soft', () => {
        const { feed, played, advance } = makeFeed();
        feed.feed(gamepad([], [1, 0, 0, 0]));
        expect(played.length).toBe(1);
        expect(played[0]).toEqual([scaled(8)]);
        advance(100);
        feed.feed(gamepad([], [0, 0, 0, 0]));
        expect(played.length).toBe(2);
        expect(played[1]).toEqual([scaled(4)]);
    });

    test('Guide press plays the envelope; a second press closes with a soft tick', () => {
        const { feed, played, advance } = makeFeed();
        feed.feed(gamepad([16]));
        expect(played[0]).toEqual([scaled(12), scaled(6), scaled(18), scaled(6), scaled(24)]);
        advance(100);
        feed.feed(gamepad([]));
        advance(100);
        feed.feed(gamepad([16]));
        expect(played[played.length - 1]).toEqual([scaled(4)]);
    });
});
