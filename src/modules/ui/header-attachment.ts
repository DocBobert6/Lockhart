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
export type HeaderAttachReason = 'first' | 'observer' | 'history' | 'retry';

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
    // Build 4.1 probe fields.
    private fallbackShownCount = 0;
    private lastFallbackShownAt: number | null = null;
    private observerRoot: string | null = null;
    private lastFailureReason: string | null = null;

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

    /** The floating fallback button became visible (transition). */
    recordFallbackShown(now: number): void {
        this.fallbackShownCount++;
        this.lastFallbackShownAt = now;
    }

    /** Which node the MutationObserver is rooted on. */
    recordObserverRoot(root: string): void {
        this.observerRoot = root;
    }

    /** Why the last checkHeader() could not attach (null = attached). */
    recordFailureReason(reason: string | null): void {
        this.lastFailureReason = reason;
    }

    getStats(): {
        attachCount: number;
        lastRemovedAt: number | null;
        lastReason: HeaderAttachReason | null;
        fallbackShownCount: number;
        lastFallbackShownAt: number | null;
        observerRoot: string | null;
        lastFailureReason: string | null;
    } {
        return {
            attachCount: this.attachCount,
            lastRemovedAt: this.lastRemovedAt,
            lastReason: this.lastReason,
            fallbackShownCount: this.fallbackShownCount,
            lastFallbackShownAt: this.lastFallbackShownAt,
            observerRoot: this.observerRoot,
            lastFailureReason: this.lastFailureReason,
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

/* ------------------------------------------------------------------ */
/* Build 4.1 — lockout-proof settings access.                          */
/*                                                                     */
/* Build 4 device verdict (2026-12-13): the header button showed      */
/* for a second on the library page, disappeared, and Settings was    */
/* unreachable — the same failure as Test 3, so the 3.2 observer      */
/* re-append did not hold on device. Audit of the 3.2 code:           */
/*  1. The observer rooted on `#gamepass-root` captured once; if       */
/*     React replaces that node, it watches a detached tree forever.  */
/*  2. checkHeader() gave up silently when its right-section          */
/*     selector missed the re-rendered header; nothing retried.       */
/*  3. STATES.isPlaying gates the observer; a stuck-true flag would   */
/*     disable re-append permanently.                                 */
/*  4. The header selector itself may stop matching after re-render.  */
/*                                                                     */
/* 4.1 answers all four, belt and braces: observer rooted on          */
/* document.documentElement, target fallback chain, a 1s watchdog     */
/* retry, and a floating fallback settings button outside React's     */
/* tree that is visible whenever the header button is not. Even if    */
/* every header theory is wrong, Settings stays reachable.            */
/* ------------------------------------------------------------------ */

/** Where checkHeader() will append the wrapper, in preference order. */
export type HeaderTargetKind = 'right-section' | 'header' | 'unsupported-page' | 'none';

/**
 * Target fallback chain: the header's right section if it exists,
 * else the header element itself (never silently give up while a
 * header exists), else the unsupported-market page's buttons.
 */
export function resolveHeaderTargetKind(
    hasRightSection: boolean,
    hasHeader: boolean,
    hasUnsupportedButtons: boolean,
): HeaderTargetKind {
    if (hasRightSection) return 'right-section';
    if (hasHeader) return 'header';
    if (hasUnsupportedButtons) return 'unsupported-page';
    return 'none';
}

/**
 * The floating fallback button shows exactly when the header
 * button is not visible and no stream is running (mid-stream the
 * GameBar settings action covers it). No duplicates: header
 * button visible => fallback hidden.
 */
export function shouldShowFallbackButton(headerButtonVisible: boolean, isPlaying: boolean): boolean {
    return !headerButtonVisible && !isPlaying;
}

/**
 * Watchdog decision (1s tick): re-run checkHeader() only while
 * the wrapper is missing and no stream is running; idle (cheap
 * visibility sync only) once attached. The watchdog itself never
 * stops, so a later wipe is always noticed even if the
 * MutationObserver died with a replaced root.
 */
export function shouldRetryAttach(wrapperInHeader: boolean, isPlaying: boolean): boolean {
    return !wrapperInHeader && !isPlaying;
}

/** Observer root is always the document element — never a
 *  replaceable app node like #gamepass-root. */
export const OBSERVER_ROOT_KIND = 'documentElement' as const;
