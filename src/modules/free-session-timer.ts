/**
 * Lockhart Build 3.1 — free-tier session timer + auto re-queue.
 * Pure matchers are unit-tested with `bun test`; the timer itself
 * is DOM-bound (MutationObserver + setTimeout) and lives in
 * FreeSessionTimer below.
 *
 * The public free ad-supported tier is 30-minute sessions with
 * ~3 minutes of non-skippable pre-roll ads before each one; ads
 * never interrupt play; after a session ends you watch another
 * set to start a new one. There is no session-type field in any
 * client payload the script can read, so free-tier detection is
 * OBSERVATIONAL and one-directional: the warning arms ONLY if a
 * pre-roll ad break was actually seen on this page before the
 * stream started. Game Pass / paid Cloud Playtime sessions never
 * show pre-roll ads, so they can never be nagged — a missed ad
 * break just means no warning (false negative), never a false
 * positive.
 *
 * What is deliberately NOT done: ads are never hidden, muted,
 * skipped, or run in the background, and no second session is
 * warmed up. The re-queue only clicks the session-end screen's
 * own action, in the foreground, exactly as Microsoft serves it.
 */
import { BxLogger } from "@utils/bx-logger";
import { STATES } from "@utils/global";
import { CE } from "@utils/html";
import { Toast } from "@utils/toast";
import { t } from "@utils/translation";
import {
    FREE_SESSION_WARNING_AT_MS,
    isAdBreakText,
    isSessionEndText,
    isRequeueButtonText,
} from "./free-session-matchers";

const LOG_TAG = 'FreeSessionTimer';

/** How long after a session ends to look for its end screen. */
const REQUEUE_WATCH_MS = 90 * 1000;

export class FreeSessionTimer {
    private static instance: FreeSessionTimer | null = null;
    public static getInstance(): FreeSessionTimer {
        return FreeSessionTimer.instance ?? (FreeSessionTimer.instance = new FreeSessionTimer());
    }

    private adBreakSeen = false;
    private armed = false;
    private warnTimer: number | null = null;
    private $banner: HTMLElement | null = null;
    private adObserver: MutationObserver | null = null;
    private requeueObserver: MutationObserver | null = null;
    private requeueTimer: number | null = null;

    private constructor() {}

    /** Watch for the pre-roll ad break. Re-armed after every stream. */
    startAdWatch() {
        this.adBreakSeen = false;
        this.adObserver?.disconnect();
        if (typeof MutationObserver === 'undefined') {
            return;
        }

        const observer = new MutationObserver(mutations => {
            // Ads play before the stream starts; anything matching
            // while a game is playing is not the pre-roll break.
            if (STATES.isPlaying) {
                return;
            }
            for (const mutation of mutations) {
                for (const node of Array.from(mutation.addedNodes)) {
                    if (!(node instanceof Element)) {
                        continue;
                    }
                    // Cheap pre-check before the regex: the counter
                    // text always contains "Ad ".
                    const text = node.textContent || '';
                    if (!text.includes('Ad ')) {
                        continue;
                    }
                    if (isAdBreakText(text)) {
                        this.adBreakSeen = true;
                        BxLogger.info(LOG_TAG, 'pre-roll ad break seen — session is free-tier');
                        observer.disconnect();
                        this.adObserver = null;
                        return;
                    }
                }
            }
        });
        observer.observe(document.documentElement, {
            childList: true,
            subtree: true,
            characterData: true,
        });
        this.adObserver = observer;
    }

    /** A stream started: arm the warning only if ads were seen. */
    onStreamPlaying() {
        this.clearWarning();
        if (!this.adBreakSeen) {
            BxLogger.info(LOG_TAG, 'no pre-roll ads seen — not a free-tier session, no warning');
            return;
        }
        this.adBreakSeen = false;
        this.armed = true;
        BxLogger.info(LOG_TAG, 'free-tier session — warning armed at 25:00');
        this.warnTimer = window.setTimeout(() => this.showWarning(), FREE_SESSION_WARNING_AT_MS);
    }

    /** A stream ended: disarm, and try the auto re-queue. */
    onStreamStopped() {
        this.clearWarning();
        const wasArmed = this.armed;
        this.armed = false;
        this.startAdWatch();
        if (wasArmed) {
            this.watchForRequeue();
        }
    }

    private showWarning() {
        if (!this.armed) {
            return;
        }
        const msg = t('session-ends-soon');
        Toast.show(msg, '⏰', { instant: true });
        BxLogger.info(LOG_TAG, 'warning shown at 25:00');

        if (!this.$banner) {
            const $banner = CE('div', {
                class: 'bx-free-session-warning',
                style: 'position:fixed;top:12px;left:50%;transform:translateX(-50%);z-index:9999;background:rgba(0,0,0,.88);color:#fff;border:1px solid #107c10;border-radius:8px;padding:10px 16px;font:400 1rem "Segoe UI",Arial,sans-serif;display:flex;gap:12px;align-items:center;',
            }, CE('span', false, msg));
            const $dismiss = CE('button', {
                style: 'background:none;border:none;color:#fff;font-size:1.2rem;cursor:pointer;padding:0 4px;',
            }, '✕');
            $dismiss.addEventListener('click', () => this.hideBanner());
            $banner.appendChild($dismiss);
            document.documentElement.appendChild($banner);
            this.$banner = $banner;
        }
        this.$banner.classList.remove('bx-gone');
    }

    private hideBanner() {
        this.$banner?.classList.add('bx-gone');
    }

    private clearWarning() {
        if (this.warnTimer !== null) {
            window.clearTimeout(this.warnTimer);
            this.warnTimer = null;
        }
        this.hideBanner();
    }

    /**
     * After a free session ends, watch for the session-end screen
     * and click its own action once, in the foreground — the ads
     * then play exactly as Microsoft serves them, and the same
     * title relaunches. Clicks at most once, only while still on
     * a /play page, and only when both the end context AND a
     * matching button are present. Otherwise does nothing.
     */
    private watchForRequeue() {
        if (typeof MutationObserver === 'undefined') {
            return;
        }
        if (!window.location.pathname.match(/^\/[a-zA-Z]{2}-[a-zA-Z]{2}\/play/)) {
            BxLogger.info(LOG_TAG, 're-queue skipped: not on a /play page');
            return;
        }

        const tryRequeue = (): boolean => {
            const root = document.querySelector('#gamepass-root') ?? document.body;
            const text = root.textContent || '';
            if (!isSessionEndText(text)) {
                return false;
            }
            const buttons = root.querySelectorAll<HTMLElement>('button, a[role=button], [role=button]');
            for (const $btn of Array.from(buttons)) {
                const label = ($btn.textContent || '').trim();
                if (label && isRequeueButtonText(label)) {
                    BxLogger.info(LOG_TAG, 're-queue: clicking end-screen action "' + label + '"');
                    $btn.click();
                    return true;
                }
            }
            BxLogger.info(LOG_TAG, 're-queue: end screen seen but no matching action');
            return false;
        };

        if (tryRequeue()) {
            return;
        }

        const observer = new MutationObserver(() => {
            if (tryRequeue()) {
                this.stopRequeueWatch();
            }
        });
        observer.observe(document.documentElement, { childList: true, subtree: true });
        this.requeueObserver = observer;
        this.requeueTimer = window.setTimeout(() => {
            BxLogger.info(LOG_TAG, 're-queue: no end-screen action within 90s, giving up');
            this.stopRequeueWatch();
        }, REQUEUE_WATCH_MS);
    }

    private stopRequeueWatch() {
        this.requeueObserver?.disconnect();
        this.requeueObserver = null;
        if (this.requeueTimer !== null) {
            window.clearTimeout(this.requeueTimer);
            this.requeueTimer = null;
        }
    }
}
