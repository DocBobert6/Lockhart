/**
 * Lockhart Build 3.1 — unit tests for the header-button race fix.
 * Pure state logic, no DOM, no stream.
 * Run with: bun test
 *
 * The regression: on Build 3 the button only ever unhid inside the
 * 'xcloud.server' listener, but 'ready' fires during login, before
 * the header is built to hear it. A header built after login
 * resolved therefore stayed hidden forever. These tests FAIL on
 * that old behaviour (listen-only) and PASS on the new
 * state-driven behaviour.
 */
import { describe, test, expect } from 'bun:test';
import { HeaderButtonVisibility, isLoginResolved } from './header-visibility';

describe('header-visibility', () => {
    test('isLoginResolved: token or regions mean resolved', () => {
        expect(isLoginResolved('', {})).toBe(false);
        expect(isLoginResolved('gs-token', {})).toBe(true);
        expect(isLoginResolved('', { EASTUS: {} })).toBe(true);
        expect(isLoginResolved('gs-token', { EASTUS: {} })).toBe(true);
    });

    test('header built AFTER login resolved shows the button (the Test 2 race)', () => {
        const visibility = new HeaderButtonVisibility();
        // 'ready' already fired before the header existed: no event
        // is ever delivered to this header — the old listen-only
        // code stayed hidden here. State-driven code must recover.
        visibility.onHeaderBuilt(isLoginResolved('gs-token', { EASTUS: {} }));
        expect(visibility.isShown).toBe(true);
    });

    test('event received while listening still shows the button', () => {
        const visibility = new HeaderButtonVisibility();
        visibility.onHeaderBuilt(false);
        expect(visibility.isShown).toBe(false);
        visibility.onServerEvent();
        expect(visibility.isShown).toBe(true);
    });

    test('event fired before the header, then header built, still shows', () => {
        const visibility = new HeaderButtonVisibility();
        visibility.onServerEvent();
        visibility.onHeaderBuilt(false);
        expect(visibility.isShown).toBe(true);
    });

    test('signed-out / login pending: stays hidden', () => {
        const visibility = new HeaderButtonVisibility();
        visibility.onHeaderBuilt(isLoginResolved('', {}));
        expect(visibility.isShown).toBe(false);
    });
});
