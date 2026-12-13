/**
 * Lockhart Build 3.2 — unit tests for the persistent header
 * attachment fix. Pure decision logic, no DOM, no stream.
 * Run with: bun test
 *
 * The regression (Test 3): the 3.1 state-driven unhide worked —
 * the button SHOWED for ~1 second — then a React re-render of
 * the header subtree removed the script's appended wrapper and
 * nothing ever re-appended it, because the injected useEffect
 * is mount-only, `ui.header.rendered` never re-fires, and
 * watchHeader() stops after its first hit. These tests FAIL on
 * that old one-shot behaviour (no tracker, no re-append
 * decision, no label re-sync) and PASS on the new persistent
 * one.
 */
import { describe, test, expect } from 'bun:test';
import { HeaderAttachmentTracker, resolveHeaderLabel, resolveHeaderTargetKind, shouldShowFallbackButton, shouldRetryAttach, OBSERVER_ROOT_KIND } from './header-attachment';

describe('header-attachment', () => {
    test('attached inside the header: no re-append needed', () => {
        const tracker = new HeaderAttachmentTracker();
        expect(tracker.needsReappend(true, true)).toBe(false);
    });

    test('wrapper removed by a header re-render: re-append needed (the Test 3 wipe)', () => {
        const tracker = new HeaderAttachmentTracker();
        // First append landed (Test 3, ~7s in).
        tracker.recordAppend('first');
        expect(tracker.getStats().attachCount).toBe(1);

        // React re-rendered the header subtree: the foreign node
        // is gone. The old one-shot code had no decision here at
        // all — the button simply stayed gone forever.
        expect(tracker.needsReappend(false, false)).toBe(true);

        // The observer path re-appends the SAME node.
        tracker.recordDetectedMissing(1_000);
        tracker.recordAppend('observer');
        const stats = tracker.getStats();
        expect(stats.attachCount).toBe(2);
        expect(stats.lastRemovedAt).toBe(1_000);
        expect(stats.lastReason).toBe('observer');
    });

    test('connected but no longer inside the header: re-append needed', () => {
        const tracker = new HeaderAttachmentTracker();
        expect(tracker.needsReappend(true, false)).toBe(true);
    });

    test('history navigation rebuilds the header: re-append via history', () => {
        const tracker = new HeaderAttachmentTracker();
        tracker.recordAppend('first');
        tracker.recordDetectedMissing(2_000);
        tracker.recordAppend('history');
        expect(tracker.getStats().attachCount).toBe(2);
        expect(tracker.getStats().lastReason).toBe('history');
    });

    test('label re-sync: region once login resolves, fallback before (Test 3 read LOCKHART)', () => {
        // At first-append time the server list was not fetched
        // yet, so the label fell back — the pill read LOCKHART.
        expect(resolveHeaderLabel(null, 'Lockhart')).toEqual({ label: 'Lockhart', source: 'fallback' });
        // On re-append after login resolved, the region short
        // name is available and must win.
        expect(resolveHeaderLabel('NCUS', 'Lockhart')).toEqual({ label: 'NCUS', source: 'region' });
    });

    test('stats start at zero appends, no removal seen', () => {
        const tracker = new HeaderAttachmentTracker();
        expect(tracker.getStats()).toEqual({ attachCount: 0, lastRemovedAt: null, lastReason: null, fallbackShownCount: 0, lastFallbackShownAt: null, observerRoot: null, lastFailureReason: null });
    });
});

describe('header fallback (Build 4.1 lockout-proofing)', () => {
    test('target chain: right-section wins, header itself next, never give up while a header exists', () => {
        expect(resolveHeaderTargetKind(true, true, false)).toBe('right-section');
        expect(resolveHeaderTargetKind(false, true, false)).toBe('header');
        expect(resolveHeaderTargetKind(false, false, true)).toBe('unsupported-page');
        expect(resolveHeaderTargetKind(false, false, false)).toBe('none');
    });

    test('fallback shows exactly when the header button is not visible and not streaming', () => {
        expect(shouldShowFallbackButton(false, false)).toBe(true);
        expect(shouldShowFallbackButton(true, false)).toBe(false);
        expect(shouldShowFallbackButton(false, true)).toBe(false);
        expect(shouldShowFallbackButton(true, true)).toBe(false);
    });

    test('watchdog retries only while missing and not streaming', () => {
        expect(shouldRetryAttach(false, false)).toBe(true);
        expect(shouldRetryAttach(true, false)).toBe(false);
        expect(shouldRetryAttach(false, true)).toBe(false);
    });

    test('observer roots on documentElement, never a replaceable app node', () => {
        expect(OBSERVER_ROOT_KIND).toBe('documentElement');
    });

    test('probe stats record fallback, observer root and failure reason', () => {
        const tracker = new HeaderAttachmentTracker();
        tracker.recordObserverRoot('documentElement');
        tracker.recordFailureReason('no-header');
        tracker.recordFallbackShown(5_000);
        tracker.recordFallbackShown(9_000);
        const stats = tracker.getStats();
        expect(stats.observerRoot).toBe('documentElement');
        expect(stats.lastFailureReason).toBe('no-header');
        expect(stats.fallbackShownCount).toBe(2);
        expect(stats.lastFallbackShownAt).toBe(9_000);
        tracker.recordFailureReason(null);
        expect(tracker.getStats().lastFailureReason).toBeNull();
    });
});
