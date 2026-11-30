/**
 * Lockhart Build 3.2 — header attachment persistence.
 * Pure decision logic, unit-tested with `bun test`. No DOM, no imports.
 *
 * Test 3 proved the 3.1 state-driven unhide worked — the button
 * SHOWED for ~1 second on the library page — then DISAPPEARED and
 * never returned. Root cause: the script appends its buttons
 * wrapper into the Xbox app's React-owned header (a single
 * `appendChild` in checkHeader), and when the page finishes
 * booting (profile photo loading, popups, tiles filling in),
 * React re-renders the header subtree and removes the foreign
 * node. Nothing ever re-appended it: the injected useEffect is
 * mount-only (empty deps), `ui.header.rendered` never re-fires
 * on updates, watchHeader() stops after its first hit, and
 * onHistoryChanged never re-checked the header.
 *
 * So attachment is now PERSISTENT, not one-shot: a
 * MutationObserver (HeaderSection, started from main()) watches
 * for the wrapper being wiped and re-runs checkHeader(). This
 * module holds the pure decisions that observer uses, plus the
 * shared attach counter the Settings → Device probe readout
 * exposes — so Test 4 can prove the re-append is keeping up.
 */

/** Why a (re-)append happened — logged on every append. */
export type HeaderAttachReason = 'first' | 'observer' | 'history';

/**
 * Pick the header button's label, and say which source won.
 * At first-append time the server list may not be fetched yet
 * (Test 3: the pill read "LOCKHART", the fallback, not "NCUS"),
 * so the label must be re-synced on EVERY re-append, once login
 * has resolved and the region short name is available.
 */
export function resolveHeaderLabel(
    regionShortName: string | null,
    fallback: string,
): { label: string; source: 'region' | 'fallback' } {
    if (regionShortName) {
        return { label: regionShortName, source: 'region' };
    }
    return { label: fallback, source: 'fallback' };
}

/**
 * Tracks one header attachment: how many times the wrapper was
 * appended, and when it was last seen missing. The observer path
 * consults needsReappend() on every mutation batch; the probe
 * readout in Settings → Device exposes getStats().
 */
export class HeaderAttachmentTracker {
    private attachCount = 0;
    private lastRemovedAt: number | null = null;
    private lastReason: HeaderAttachReason | null = null;

    /**
     * True when the wrapper must be (re-)appended: it is no
     * longer in the document, or it is attached somewhere other
     * than inside the header's right-section element.
     */
    needsReappend(isConnected: boolean, containedInHeader: boolean): boolean {
        return !isConnected || !containedInHeader;
    }

    /** The watcher saw the wrapper missing — record when. */
    recordDetectedMissing(now: number): void {
        this.lastRemovedAt = now;
    }

    /** A (re-)append landed. */
    recordAppend(reason: HeaderAttachReason): void {
        this.attachCount++;
        this.lastReason = reason;
    }

    getStats(): { attachCount: number; lastRemovedAt: number | null; lastReason: HeaderAttachReason | null } {
        return {
            attachCount: this.attachCount,
            lastRemovedAt: this.lastRemovedAt,
            lastReason: this.lastReason,
        };
    }
}

/**
 * The shared tracker for the live page. HeaderSection updates it
 * on every append / detected removal; the Settings → Device
 * probe readout reads it. (A module-level singleton is safe
 * here: this file imports nothing, so no import cycle.)
 */
export const headerAttachStats = new HeaderAttachmentTracker();
