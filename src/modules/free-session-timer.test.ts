/**
 * Lockhart Build 3.1 — unit tests for the free-session timer matchers.
 * Pure text matching, no DOM, no stream.
 * Run with: bun test
 *
 * The safety property under test: the warning arms ONLY on an
 * observed pre-roll ad break, so a paid / Game Pass session can
 * never be nagged. The ad counter text ("Ad 1 of 5") is Xbox's ad
 * overlay DOM — the game itself renders in <video>/<canvas>, so
 * it cannot produce this text. The re-queue matcher only accepts
 * a button's own exact label, so a library "Play" button can
 * never be clicked by substring.
 */
import { describe, test, expect } from 'bun:test';
import {
    FREE_SESSION_WARNING_AT_MS,
    isAdBreakText,
    isSessionEndText,
    isRequeueButtonText,
} from './free-session-matchers';

describe('free-session-timer', () => {
    test('warning fires at 25:00 into the 30-minute session', () => {
        expect(FREE_SESSION_WARNING_AT_MS).toBe(25 * 60 * 1000);
    });

    test('ad-break counter text matches, game text does not', () => {
        expect(isAdBreakText('Ad 1 of 5')).toBe(true);
        expect(isAdBreakText('Ad 12 of 12')).toBe(true);
        expect(isAdBreakText('ad 3 of 5')).toBe(true);
        expect(isAdBreakText('Adapter settings')).toBe(false);
        expect(isAdBreakText('Add 1 of 5')).toBe(false);
        expect(isAdBreakText('Advertisement')).toBe(false);
        expect(isAdBreakText('')).toBe(false);
    });

    test('session-end context matches, ordinary text does not', () => {
        expect(isSessionEndText('Your session has ended')).toBe(true);
        expect(isSessionEndText("Time's up!")).toBe(true);
        expect(isSessionEndText('Out of time')).toBe(true);
        expect(isSessionEndText('Your 30 minutes are up')).toBe(true);
        expect(isSessionEndText('Jump back in')).toBe(false);
        expect(isSessionEndText('Play with Game Pass')).toBe(false);
    });

    test('re-queue buttons match by exact label only', () => {
        expect(isRequeueButtonText('Play again')).toBe(true);
        expect(isRequeueButtonText('Watch ads')).toBe(true);
        expect(isRequeueButtonText('Watch ad')).toBe(true);
        expect(isRequeueButtonText('Continue')).toBe(true);
        expect(isRequeueButtonText('Start new session')).toBe(true);
        expect(isRequeueButtonText('Play')).toBe(true);
        expect(isRequeueButtonText('  Play again  ')).toBe(true);
        expect(isRequeueButtonText('Play with Game Pass')).toBe(false);
        expect(isRequeueButtonText('Play now and watch ads')).toBe(false);
        expect(isRequeueButtonText('')).toBe(false);
    });
});
