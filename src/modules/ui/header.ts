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

export class HeaderSection {
    private static instance: HeaderSection;
    public static getInstance = () => HeaderSection.instance ?? (HeaderSection.instance = new HeaderSection());
    private readonly LOG_TAG = 'HeaderSection';

    private $btnRemotePlay: HTMLElement | null;
    private $btnSettings: HTMLElement;
    private $buttonsWrapper: HTMLElement;
    private visibility = new HeaderButtonVisibility();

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

                // Show server name
                $btnSettings.querySelector('span')!.textContent = getPreferredServerRegion(true) || t('better-xcloud');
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
     */
    private syncSettingsButtonFromState() {
        this.visibility.onHeaderBuilt(isLoginResolved(STATES.gsToken, STATES.serverRegions));
        if (!this.visibility.isShown) {
            return;
        }
        this.$btnSettings.querySelector('span')!.textContent = getPreferredServerRegion(true) || t('better-xcloud');
        this.$btnSettings.classList.remove('bx-gone');
        BxLogger.info(this.LOG_TAG, 'settings button shown from state (login already resolved)');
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
        const selector = '#gamepass-root header[class^=Header-module__header]';
        const tryCheck = () => {
            if (document.querySelector(selector)) {
                BxLogger.info(LOG_TAG, 'header found by fallback watcher');
                HeaderSection.getInstance().checkHeader();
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

    checkHeader = () => {
        const $header = document.querySelector('#gamepass-root header[class^=Header-module__header]');
        if (!$header) {
            BxLogger.info(this.LOG_TAG, 'checkHeader: no header element yet');
            return;
        }

        let $target = $header.querySelector('div[class*=EdgewaterHeader-module__rightSectionSpacing], div[class*=RemotePlayHeader-module__rightSectionSpacing]');
        if (!$target) {
            $target = document.querySelector('div[class^=UnsupportedMarketPage-module__buttons]');
        }

        // Add the Settings button to the web page
        $target?.appendChild(this.$buttonsWrapper);
        BxLogger.info(this.LOG_TAG, 'checkHeader: settings button appended to header');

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
