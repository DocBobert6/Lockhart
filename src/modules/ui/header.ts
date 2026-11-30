import { isFullVersion } from "@macros/build" with { type: "macro" };

import { SCRIPT_VERSION, STATES } from "@utils/global";
import { createButton, ButtonStyle, CE } from "@utils/html";
import { BxIcon } from "@utils/bx-icon";
import { getPreferredServerRegion } from "@utils/region";
import { RemotePlayManager } from "@/modules/remote-play-manager";
import { t } from "@utils/translation";
import { SettingsDialog } from "./dialog/settings-dialog";
import { GlobalPref } from "@/enums/pref-keys";
import { getGlobalPref } from "@/utils/pref-utils";
import { BxLogger } from "@/utils/bx-logger";
import { BxEventBus } from "@/utils/bx-event-bus";
import { BlockFeature } from "@/enums/pref-values";
import { Toast } from "@/utils/toast";
import { HeaderButtonVisibility, isLoginResolved } from "./header-visibility";
import { headerAttachStats, resolveHeaderLabel, type HeaderAttachReason } from "./header-attachment";

export class HeaderSection {
    private static instance: HeaderSection;
    public static getInstance = () => HeaderSection.instance ?? (HeaderSection.instance = new HeaderSection());
    private readonly LOG_TAG = 'HeaderSection';

    /** The Xbox app's header element (React-owned). */
    private static readonly HEADER_SELECTOR = '#gamepass-root header[class^=Header-module__header]';

    private $btnRemotePlay: HTMLElement | null;
    private $btnSettings: HTMLElement;
    private $buttonsWrapper: HTMLElement;
    private visibility = new HeaderButtonVisibility();

    /** Persistent re-append watcher (Build 3.2) — null until started. */
    private attachmentObserver: MutationObserver | null = null;

    constructor() {
        BxLogger.info(this.LOG_TAG, 'constructor()');

        if (isFullVersion()) {
            this.$btnRemotePlay = createButton({
                classes: ['bx-header-remote-play-button', 'bx-gone'],
                icon: BxIcon.REMOTE_PLAY,
                title: t('remote-play'),
                style: ButtonStyle.GHOST | ButtonStyle.FOCUSABLE | ButtonStyle.CIRCULAR,
                onClick: e => RemotePlayManager.getInstance()?.togglePopup(),
            });
        } else {
            this.$btnRemotePlay = null;
        }

        let $btnSettings = this.$btnSettings = createButton({
            classes: ['bx-header-settings-button', 'bx-gone'],
            label: t('better-xcloud'),
            style: ButtonStyle.FROSTED | ButtonStyle.DROP_SHADOW | ButtonStyle.FOCUSABLE | ButtonStyle.FULL_HEIGHT,
            onClick: e => SettingsDialog.getInstance().show(),
        });

        this.$buttonsWrapper = CE('div', false,
            !getGlobalPref(GlobalPref.BLOCK_FEATURES).includes(BlockFeature.REMOTE_PLAY) ? this.$btnRemotePlay : null,
            this.$btnSettings,
        );

        BxEventBus.Script.on('xcloud.server', ({status}) => {
            if (status === 'ready') {
                STATES.isSignedIn = true;

                // Show server name — re-synced on every
                // re-append too (see syncSettingsButtonFromState).
                const { label, source } = resolveHeaderLabel(getPreferredServerRegion(true), t('better-xcloud'));
                $btnSettings.querySelector('span')!.textContent = label;
                BxLogger.info(this.LOG_TAG, 'settings button label synced (xcloud.server ready, label source: ' + source + ')');
                const PREF_LATEST_VERSION = getGlobalPref(GlobalPref.VERSION_LATEST);
                // Show new update status
                if (!SCRIPT_VERSION.includes('beta') && PREF_LATEST_VERSION && PREF_LATEST_VERSION !== SCRIPT_VERSION) {
                    $btnSettings.setAttribute('data-update-available', 'true');
                }
            } else if (status === 'error') {
                Toast.show(t('server-list-error'), '❌', { instant: true });
            } else if (status === 'unavailable') {
                STATES.supportedRegion = false;

                // Open Settings dialog on Unsupported page
                const $unsupportedPage = document.querySelector<HTMLElement>('div[class^=UnsupportedMarketPage-module__container]');
                if ($unsupportedPage) {
                    SettingsDialog.getInstance().show();
                }
            }

            this.visibility.onServerEvent();
            $btnSettings.classList.remove('bx-gone');
            BxLogger.info(this.LOG_TAG, 'settings button shown (xcloud.server event: ' + status + ')');
        });

        // State-driven sync (Build 3.1): the 'ready' event fires
        // during login, before this header is built to hear it,
        // and the bus has no replay — so a listen-only button
        // stayed hidden forever (Test 2). If login already
        // resolved, show the button now.
        this.syncSettingsButtonFromState();
    }

    /**
     * Show the settings button from current state, not from a
     * future event: if login already resolved (server list
     * fetched), unhide now and label it with the server region.
     * Runs on EVERY (re-)append, not just the first — at
     * first-append time the server list may not be fetched yet
     * (Test 3: the pill read "LOCKHART", the fallback), so the
     * label must be re-synced once login has resolved.
     */
    private syncSettingsButtonFromState() {
        this.visibility.onHeaderBuilt(isLoginResolved(STATES.gsToken, STATES.serverRegions));
        if (!this.visibility.isShown) {
            return;
        }
        const { label, source } = resolveHeaderLabel(getPreferredServerRegion(true), t('better-xcloud'));
        this.$btnSettings.querySelector('span')!.textContent = label;
        this.$btnSettings.classList.remove('bx-gone');
        BxLogger.info(this.LOG_TAG, 'settings button shown from state (login already resolved, label source: ' + source + ')');
    }

    /**
     * Fallback for a missed header patch (Build 3.1): if
     * `ui.header.rendered` never fires (injectHeaderUseEffect
     * found no match in the header chunk), poll for the header
     * element and run checkHeader() when it appears. Started
     * from main(); stops after the first hit or 60s.
     */
    static watchHeader() {
        const LOG_TAG = 'HeaderSection';
        const selector = HeaderSection.HEADER_SELECTOR;
        const tryCheck = () => {
            if (document.querySelector(selector)) {
                BxLogger.info(LOG_TAG, 'header found by fallback watcher');
                HeaderSection.getInstance().checkHeader('first');
                return true;
            }
            return false;
        };
        if (tryCheck()) {
            return;
        }
        let elapsed = 0;
        const id = window.setInterval(() => {
            elapsed += 500;
            if (tryCheck() || elapsed >= 60000) {
                window.clearInterval(id);
                if (elapsed >= 60000) {
                    BxLogger.info(LOG_TAG, 'header fallback watcher stopped (header never appeared)');
                }
            }
        }, 500);
    }

    /**
     * Persistent re-append watcher (Build 3.2). Test 3 proved a
     * one-shot append is not enough: the button SHOWED for ~1
     * second, then a React re-render of the header subtree
     * removed the script's foreign node and nothing ever put it
     * back — the injected useEffect is mount-only, so
     * `ui.header.rendered` never re-fires, and watchHeader()
     * stops after its first hit.
     *
     * The observer only REACTS: while the wrapper is attached
     * inside the header it does nothing (one cheap isConnected
     * check per mutation batch — no polling, no per-frame work).
     * When a batch wipes the wrapper it re-runs checkHeader()
     * once, re-appending the SAME node (never a clone, never
     * innerHTML on the header), so the single HeaderSection
     * instance, its listener, and its visibility state stay
     * intact. Started once from main(), alongside watchHeader().
     * It does not run during a stream: the header is gone then,
     * and the GameBar settings action covers settings mid-game.
     */
    startAttachmentWatcher() {
        if (this.attachmentObserver || typeof MutationObserver === 'undefined') {
            return;
        }

        const observer = new MutationObserver(() => {
            // During a stream the header is gone; the GameBar
            // settings action (Build 3.1) covers settings there.
            if (STATES.isPlaying) {
                return;
            }

            const $header = document.querySelector(HeaderSection.HEADER_SELECTOR);
            const containedInHeader = !!$header && $header.contains(this.$buttonsWrapper);
            if (!headerAttachStats.needsReappend(this.$buttonsWrapper.isConnected, containedInHeader)) {
                return;
            }

            // The wrapper was wiped by a header re-render.
            headerAttachStats.recordDetectedMissing(Date.now());
            BxLogger.info(this.LOG_TAG, 'header attachment watcher: wrapper missing after re-render, re-appending');
            this.checkHeader('observer');
        });

        // #gamepass-root may not exist yet at document-start;
        // observe the document root so the watcher is live
        // before the header mounts.
        const $root = document.querySelector('#gamepass-root') ?? document.documentElement;
        observer.observe($root, { childList: true, subtree: true });
        this.attachmentObserver = observer;
        BxLogger.info(this.LOG_TAG, 'header attachment watcher started');
    }

    checkHeader = (reason: HeaderAttachReason = 'first') => {
        const $header = document.querySelector(HeaderSection.HEADER_SELECTOR);
        if (!$header) {
            BxLogger.info(this.LOG_TAG, 'checkHeader: no header element yet');
            return;
        }

        let $target = $header.querySelector('div[class*=EdgewaterHeader-module__rightSectionSpacing], div[class*=RemotePlayHeader-module__rightSectionSpacing]');
        if (!$target) {
            $target = document.querySelector('div[class^=UnsupportedMarketPage-module__buttons]');
        }

        if (!$target) {
            BxLogger.info(this.LOG_TAG, 'checkHeader: no header target element yet');
            return;
        }

        // Already attached inside this header (e.g. a history
        // change re-ran checkHeader): do not count a second
        // append, but still re-sync the label — login may have
        // resolved since the first append.
        if (this.$buttonsWrapper.isConnected && $target.contains(this.$buttonsWrapper)) {
            this.syncSettingsButtonFromState();
            return;
        }

        // Add the Settings button to the web page
        $target.appendChild(this.$buttonsWrapper);
        headerAttachStats.recordAppend(reason);
        const stats = headerAttachStats.getStats();
        BxLogger.info(this.LOG_TAG, 'checkHeader: settings button appended to header (reason: ' + reason + ', attach #' + stats.attachCount + ')');

        // A re-rendered header must not wait for an event that
        // already fired — sync from state (see constructor).
        this.syncSettingsButtonFromState();

        if (!STATES.isSignedIn) {
            BxEventBus.Script.emit('xcloud.server', { status: 'signed-out' });
        }
    }

    showRemotePlayButton() {
        this.$btnRemotePlay?.classList.remove('bx-gone');
    }
}
