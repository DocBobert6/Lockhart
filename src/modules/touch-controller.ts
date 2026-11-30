import { escapeHtml } from "@utils/html";
import { Toast } from "@utils/toast";
import { BxEvent } from "@utils/bx-event";
import { NATIVE_FETCH } from "@utils/bx-flags";
import { t } from "@utils/translation";
import { BxLogger } from "@utils/bx-logger";
import { deepClone } from "@utils/global";
import { GlobalPref } from "@/enums/pref-keys";
import { getGlobalPref } from "@/utils/pref-utils";
import { TouchControllerStyleCustom, TouchControllerStyleStandard } from "@/enums/pref-values";
import { GhPagesUtils } from "@/utils/gh-pages";
import { BxEventBus } from "@/utils/bx-event-bus";
import { LOCKHART_FULL_PAD_DEFINITION, LOCKHART_FULL_PAD_LAYOUT_ID } from "@assets/touch-layouts/lockhart-full-pad";
import { TouchLayoutOverrides } from "@modules/touch-layout-overrides";

const LOG_TAG = 'TouchController';

type TouchControlLayout = {
    name: string,
    author: string,
    content: any,
};

type TouchControlDefinition = {
    name: string,
    product_id: string,
    default_layout: string,
    layouts: Record<string, TouchControlLayout>,
};

export class TouchController {
    static readonly #EVENT_SHOW_DEFAULT_CONTROLLER = new MessageEvent('message', {
            data: JSON.stringify({
                content: '{"layoutId":""}',
                target: '/streaming/touchcontrols/showlayoutv2',
                type: 'Message',
            }),
            origin: 'lockhart',
        });

    /*
    static readonly #EVENT_HIDE_CONTROLLER = new MessageEvent('message', {
            data: '{"content":"","target":"/streaming/touchcontrols/hide","type":"Message"}',
            origin: 'lockhart',
        });
    */

    static #$style: HTMLStyleElement;

    static #enabled = false;
    static #dataChannel: RTCDataChannel | null;

    static #customLayouts: Record<string, TouchControlDefinition | null> = {};
    static #baseCustomLayouts: Record<string, Record<string, TouchControlLayout>> = {};
    static #currentLayoutId: string;

    /** Picker value for Microsoft's own system default layout. */
    static readonly SYSTEM_LAYOUT_ID = 'system';
    /** Picker value for the user's saved per-game edited layout. */
    static readonly CUSTOM_LAYOUT_ID = 'custom';
    /** The Lockhart built-in full-pad layout (no per-title fetch). */
    static readonly LOCKHART_LAYOUT_ID = LOCKHART_FULL_PAD_LAYOUT_ID;

    /**
     * The layout id the picker should show as selected for the
     * current title: the saved override ('system' / 'custom'), or
     * the definition's default layout id.
     */
    static getEffectiveLayoutId(): string | undefined {
        const override = TouchController.#xboxTitleId
            ? TouchLayoutOverrides.get(TouchController.#xboxTitleId)
            : null;
        if (override) {
            return override.kind === 'system'
                ? TouchController.SYSTEM_LAYOUT_ID
                : TouchController.CUSTOM_LAYOUT_ID;
        }
        return TouchController.#customLayouts[TouchController.#xboxTitleId ?? '']?.default_layout
            ?? TouchController.#currentLayoutId;
    }

    static #customList: string[];

    static #xboxTitleId: string | null = null;

    static setXboxTitleId(xboxTitleId: string) {
        TouchController.#xboxTitleId = xboxTitleId;
    }

    static getXboxTitleId(): string | null {
        return TouchController.#xboxTitleId;
    }

    /**
     * The layout content the editor should start from: the saved
     * per-game override, else the definition's default layout,
     * else the Lockhart built-in. (The system default has no
     * layout object, so editing starts from the built-in.)
     * Always a fresh clone — the editor mutates it freely.
     */
    static getEffectiveLayoutContent(): any {
        const builtin = LOCKHART_FULL_PAD_DEFINITION.layouts[LOCKHART_FULL_PAD_LAYOUT_ID].content;
        const xboxTitleId = TouchController.#xboxTitleId;
        if (!xboxTitleId) {
            return deepClone(builtin);
        }
        const override = TouchLayoutOverrides.get(xboxTitleId);
        if (override?.kind === 'custom') {
            return deepClone(override.content);
        }
        const def = TouchController.#customLayouts[xboxTitleId];
        return deepClone(def?.layouts[def?.default_layout]?.content ?? builtin);
    }

    static getCustomLayouts() {
        const xboxTitleId = TouchController.#xboxTitleId;
        if (!xboxTitleId) {
            return null;
        }

        return TouchController.#customLayouts[xboxTitleId];
    }

    static enable() {
        TouchController.#enabled = true;
    }

    static disable() {
        TouchController.#enabled = false;
    }

    static isEnabled() {
        return TouchController.#enabled;
    }

    static #showDefault() {
        TouchController.#dispatchMessage(TouchController.#EVENT_SHOW_DEFAULT_CONTROLLER);
    }

    static #show() {
        document.querySelector('#BabylonCanvasContainer-main')?.parentElement?.classList.remove('bx-offscreen');
    }

    /*
    static #hide() {
        document.querySelector('#BabylonCanvasContainer-main')?.parentElement?.classList.add('bx-offscreen');
    }
    */

    static toggleVisibility(): boolean {
        if (!TouchController.#dataChannel) {
            return false;
        }

        const $container = document.querySelector('#BabylonCanvasContainer-main')?.parentElement;
        if (!$container) {
            return false;
        }

        $container.classList.toggle('bx-offscreen');
        return !$container.classList.contains('bx-offscreen');
    }

    static reset() {
        TouchController.#enabled = false;
        TouchController.#dataChannel = null;
        TouchController.#xboxTitleId = null;

        TouchController.#$style && (TouchController.#$style.textContent = '');
    }

    static #dispatchMessage(msg: any) {
        TouchController.#dataChannel && window.setTimeout(() => {
            TouchController.#dataChannel!.dispatchEvent(msg);
        }, 10);
    }

    static #dispatchLayouts(data: any) {
        // Load default layout
        TouchController.applyCustomLayout(null, 1000);

        BxEvent.dispatch(window, BxEvent.CUSTOM_TOUCH_LAYOUTS_LOADED);
    };

    static async requestCustomLayouts(retries: number=1) {
        const xboxTitleId = TouchController.#xboxTitleId;
        if (!xboxTitleId) {
            return;
        }

        if (xboxTitleId in TouchController.#customLayouts) {
            TouchController.#dispatchLayouts(TouchController.#customLayouts[xboxTitleId]);
            return;
        }

        retries = retries || 1;
        if (retries > 2) {
            // No per-title layout on the fork's GitHub Pages:
            // fall back to the Lockhart built-in full-pad layout,
            // so the picker lists it and the game still gets a
            // styled full pad instead of nothing.
            TouchController.#customLayouts[xboxTitleId] = deepClone(LOCKHART_FULL_PAD_DEFINITION) as unknown as TouchControlDefinition;
            // Wait for BX_EXPOSED.touchLayoutManager
            window.setTimeout(() => TouchController.#dispatchLayouts(TouchController.#customLayouts[xboxTitleId]), 1000);
            return;
        }

        // Get layout info
        try {
            const resp = await NATIVE_FETCH(GhPagesUtils.getUrl(`touch-layouts/${xboxTitleId}.json`));
            const json = await resp.json();

            const layouts = {};

            json.layouts.forEach(async (layoutName: string) => {
                let baseLayouts = {};
                if (layoutName in TouchController.#baseCustomLayouts) {
                    baseLayouts = TouchController.#baseCustomLayouts[layoutName];
                } else {
                    try {
                        const layoutUrl = GhPagesUtils.getUrl(`touch-layouts/layouts/${layoutName}.json`);
                        const resp = await NATIVE_FETCH(layoutUrl);
                        const json = await resp.json();

                        baseLayouts = json.layouts;
                        TouchController.#baseCustomLayouts[layoutName] = baseLayouts;
                    } catch (e) {}
                }

                Object.assign(layouts, baseLayouts);
            });

            json.layouts = layouts;
            TouchController.#customLayouts[xboxTitleId] = json;

            // Wait for BX_EXPOSED.touchLayoutManager
            window.setTimeout(() => TouchController.#dispatchLayouts(json), 1000);
        } catch (e) {
            // Retry
            TouchController.requestCustomLayouts(retries + 1);
        }
    }

    /**
     * Show one layout object on the stream, after `delay` ms.
     * The built-in layout, a saved override, and a picked layout
     * all go through this same call.
     */
    static showLayout(layout: TouchControlLayout, delay: number=0, layoutId?: string) {
        const xboxTitleId = TouchController.#xboxTitleId;
        if (!xboxTitleId) {
            return;
        }

        const id = layoutId ?? layout.name;

        // Show a toast with layout's name
        let msg: string;
        let html = false;
        if (layout.author) {
            const author = `<b>${escapeHtml(layout.author)}</b>`;
            msg = t('touch-control-layout-by', { name: author });
            html = true;
        } else {
            msg = t('touch-control-layout');
        }

        const layoutChanged = TouchController.#currentLayoutId !== id;
        TouchController.#currentLayoutId = id;

        layoutChanged && Toast.show(msg, layout.name, { html });

        window.setTimeout(() => {
            // Show gyroscope control in the "More options" dialog if this layout has gyroscope
            window.BX_EXPOSED.shouldShowSensorControls = JSON.stringify(layout).includes('gyroscope');

            window.BX_EXPOSED.touchLayoutManager.changeLayoutForScope({
                type: 'showLayout',
                scope: xboxTitleId,
                subscope: 'base',
                layout: {
                    id: 'System.Standard',
                    displayName: 'System',
                    layoutFile: layout,
                }
            });
        }, delay);
    }

    /**
     * Show a layout by id. Resolution order:
     *   1. 'system' — Microsoft's own default controller
     *   2. 'custom' — the saved per-game edited layout (if any)
     *   3. null/'' — the saved override, else the definition's
     *      default layout (per-title, or the Lockhart built-in)
     *   4. a layout id — from the title's definition, else the
     *      Lockhart built-in, else the system default
     */
    static applyCustomLayout(layoutId: string | null, delay: number=0) {
        // TODO: fix this
        if (!window.BX_EXPOSED.touchLayoutManager) {
            const listener = (e: Event) => {
                if (TouchController.#enabled) {
                    TouchController.applyCustomLayout(layoutId, 0);
                }
            };
            window.addEventListener(BxEvent.TOUCH_LAYOUT_MANAGER_READY, listener, { once: true });

            return;
        }

        const xboxTitleId = TouchController.#xboxTitleId;
        if (!xboxTitleId) {
            BxLogger.error(LOG_TAG, 'Invalid xboxTitleId');
            return;
        }

        // 1. System default, explicitly chosen.
        if (layoutId === TouchController.SYSTEM_LAYOUT_ID) {
            TouchController.#currentLayoutId = layoutId;
            TouchController.#enabled && TouchController.#showDefault();
            return;
        }

        const override = TouchLayoutOverrides.get(xboxTitleId);

        // 2/3. No layout id: the saved override wins, then the
        // definition's default layout.
        if (!layoutId || layoutId === TouchController.CUSTOM_LAYOUT_ID) {
            if (override?.kind === 'system') {
                TouchController.#currentLayoutId = TouchController.SYSTEM_LAYOUT_ID;
                TouchController.#enabled && TouchController.#showDefault();
                return;
            }
            if (override?.kind === 'custom') {
                TouchController.showLayout({
                    name: 'Lockhart Full Pad',
                    author: t('custom'),
                    content: override.content,
                }, delay, TouchController.CUSTOM_LAYOUT_ID);
                return;
            }

            layoutId = TouchController.#customLayouts[xboxTitleId]?.default_layout || null;
        }

        if (!layoutId) {
            BxLogger.warning(LOG_TAG, 'Invalid layoutId, show default controller');
            TouchController.#enabled && TouchController.#showDefault();
            return;
        }

        // 4. A layout id: the title's definition first, then the
        // Lockhart built-in.
        const layoutData = TouchController.#customLayouts[xboxTitleId];
        const layout = layoutData?.layouts[layoutId]
            ?? layoutData?.layouts[layoutData.default_layout]
            ?? (LOCKHART_FULL_PAD_DEFINITION.layouts as Record<string, TouchControlLayout>)[layoutId];

        if (!layout) {
            TouchController.#enabled && TouchController.#showDefault();
            return;
        }

        TouchController.showLayout(layout, delay, layoutId);
    }

    static updateCustomList() {
        TouchController.#customList = GhPagesUtils.getTouchControlCustomList();
    }

    static getCustomList(): string[] {
        return TouchController.#customList;
    }

    static hasCustomControl(productId: string): boolean {
        return TouchController.#customList?.includes(productId);
    }

    static setup() {
        // Function for testing touch control
        window.testTouchLayout = (layout: any) => {
            const { touchLayoutManager } = window.BX_EXPOSED;

            touchLayoutManager && touchLayoutManager.changeLayoutForScope({
                type: 'showLayout',
                scope: '' + TouchController.#xboxTitleId,
                subscope: 'base',
                layout: {
                    id: 'System.Standard',
                    displayName: 'Custom',
                    layoutFile: layout,
                },
            });
        };

        const $style = document.createElement('style');
        document.documentElement.appendChild($style);

        TouchController.#$style = $style;

        const PREF_STYLE_STANDARD = getGlobalPref(GlobalPref.TOUCH_CONTROLLER_STYLE_STANDARD);
        const PREF_STYLE_CUSTOM = getGlobalPref(GlobalPref.TOUCH_CONTROLLER_STYLE_CUSTOM);

        BxEventBus.Stream.on('dataChannelCreated', payload => {
            const { dataChannel } = payload;
            if (dataChannel?.label !== 'message') {
                return;
            }

            // Apply touch controller's style
            let filter = '';
            if (TouchController.#enabled) {
                if (PREF_STYLE_STANDARD === TouchControllerStyleStandard.WHITE) {
                    filter = 'grayscale(1) brightness(2)';
                } else if (PREF_STYLE_STANDARD === TouchControllerStyleStandard.MUTED) {
                    filter = 'sepia(0.5)';
                } else if (PREF_STYLE_STANDARD === TouchControllerStyleStandard.LOCKHART) {
                    // The green itself comes from the Lockhart
                    // layout's button backgrounds; this filter
                    // only warms the canvas toward green. (A CSS
                    // filter cannot recolour pure-white glyphs,
                    // so the layout JSON carries the look.)
                    filter = 'sepia(0.55) hue-rotate(72deg) saturate(2.4) brightness(1.05)';
                }
            } else if (PREF_STYLE_CUSTOM === TouchControllerStyleCustom.MUTED) {
                filter = 'sepia(0.5)';
            }

            if (filter) {
                $style.textContent = `#babylon-canvas { filter: ${filter} !important; }`;
            } else {
                $style.textContent = '';
            }

            TouchController.#dataChannel = dataChannel;

            // Fix sometimes the touch controller doesn't show at the beginning
            dataChannel.addEventListener('open', () => {
                window.setTimeout(TouchController.#show, 1000);
            });

            let focused = false;
            dataChannel.addEventListener('message', (msg: MessageEvent) => {
                if (msg.origin === 'lockhart' || typeof msg.data !== 'string') {
                    return;
                }

                // Dispatch a message to display generic touch controller
                if (msg.data.includes('touchcontrols/showtitledefault')) {
                    if (TouchController.#enabled) {
                        if (focused) {
                            TouchController.requestCustomLayouts();
                        } else {
                            TouchController.#showDefault();
                        }
                    }
                    return;
                }

                // Load custom touch layout
                try {
                    if (msg.data.includes('/titleinfo')) {
                        const json = JSON.parse(JSON.parse(msg.data).content);

                        focused = json.focused;
                        if (!json.focused) {
                            TouchController.#show();
                        }

                        TouchController.setXboxTitleId(parseInt(json.titleid, 16).toString());
                    }
                } catch (e) {
                    BxLogger.error(LOG_TAG, 'Load custom layout', e);
                }
            });
        });
    }
}
