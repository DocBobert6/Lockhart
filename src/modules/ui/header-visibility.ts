/**
 * Lockhart Build 3.1 — header settings-button visibility.
 * Pure decision logic, unit-tested with `bun test`. No DOM, no imports.
 *
 * Test 2 proved the button never appears: the ONLY unhide lived
 * inside the 'xcloud.server' event listener, but the sole 'ready'
 * emit fires during login (handleLogin, /v2/login/user) — before
 * the header is built to hear it — and the event bus has no
 * replay / sticky state. So the button stayed hidden forever.
 *
 * Visibility is now STATE-driven: if login already resolved when
 * the header is built (or re-rendered), the button shows
 * immediately instead of waiting for an event that already fired.
 */

/** Login resolved = the server list was fetched (gsToken stored). */
export function isLoginResolved(gsToken: string, serverRegions: Record<string, unknown>): boolean {
    return !!gsToken || Object.keys(serverRegions).length > 0;
}

/**
 * Tracks whether the header settings button should be visible.
 * Two paths to shown, either suffices:
 *  - the 'xcloud.server' event fired while the header was
 *    listening (the old path, kept), or
 *  - the header was (re)built after login already resolved
 *    (the new path — recovers the missed-event race).
 */
export class HeaderButtonVisibility {
    private readySeen = false;
    private shown = false;

    /** 'xcloud.server' fired (ready / error / unavailable). */
    onServerEvent() {
        this.readySeen = true;
        this.shown = true;
    }

    /** Header constructed or re-rendered; login may predate it. */
    onHeaderBuilt(loginResolved: boolean) {
        if (loginResolved || this.readySeen) {
            this.shown = true;
        }
    }

    get isShown(): boolean {
        return this.shown;
    }
}
