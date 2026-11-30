/**
 * Touch-layout editor dialog (Build 3).
 *
 * Full-screen editor over the paused game, opened from the game
 * bar. Drag a control group between the Left / Right / Upper
 * areas, resize it with Scale, fade it with Opacity, turn a
 * group off and on again. Every change re-applies live to the
 * stream, so the user sees the real controls move.
 *
 * Back discards everything and restores the layout the game had
 * when the editor opened. Done commits: the edited layout is
 * saved as this game's override (per-game override > default >
 * built-in). Reset restores the Lockhart built-in layout in the
 * editor; Done then clears the saved override. Toggling a group
 * off removes it; toggling it back restores it to its old area.
 *
 * HONEST LIMIT (same as the core): the schema has no absolute
 * positions and no dp sizes — moving means reassigning a zone,
 * resizing means `scale`. Zone assignment is discrete by nature,
 * so there is no continuous position to snap to 8dp.
 */
import { ButtonStyle, CE, createButton } from "@/utils/html";
import { NavigationDialog } from "./navigation-dialog";
import { t } from "@/utils/translation";
import { deepClone } from "@utils/global";
import { BxLogger } from "@utils/bx-logger";
import { TouchController } from "@modules/touch-controller";
import { TouchLayoutOverrides } from "@modules/touch-layout-overrides";
import { LOCKHART_FULL_PAD_LAYOUT } from "@assets/touch-layouts/lockhart-full-pad";
import {
    GROUP_LABELS,
    groupItems,
    moveGroup,
    removeGroup,
    insertGroupItems,
    applyGroupScale,
    applyGroupOpacity,
    type GroupId,
    type LayoutGroup,
    type ZoneId,
} from "@modules/touch-layout-editor-core";

const LOG_TAG = 'TouchLayoutEditorDialog';

const ZONES: Array<{ id: ZoneId, label: string }> = [
    { id: 'left', label: 'Left' },
    { id: 'right', label: 'Right' },
    { id: 'upper', label: 'Upper' },
];

type GroupState = {
    enabled: boolean,
    scale: number,
    opacity: number, // 0..1
};

export class TouchLayoutEditorDialog extends NavigationDialog {
    private static instance: TouchLayoutEditorDialog;
    public static getInstance = () => TouchLayoutEditorDialog.instance ?? (TouchLayoutEditorDialog.instance = new TouchLayoutEditorDialog());

    $container!: HTMLElement;

    private working: any = null;
    private pristine: any = null;
    private together = true;
    private resetRequested = false;
    private groupState = new Map<GroupId, GroupState>();
    private disabledStash = new Map<GroupId, { zone: ZoneId, items: any[] }>();
    private liveTimer: number | undefined;
    private $zones!: HTMLElement;
    private $btnDone!: HTMLElement;

    private constructor() {
        super();
    }

    open() {
        this.working = TouchController.getEffectiveLayoutContent();
        this.pristine = deepClone(this.working);
        this.together = true;
        this.resetRequested = false;
        this.groupState.clear();
        this.disabledStash.clear();
        this.initGroupState();
        this.buildDialog();
        this.show();
    }

    private initGroupState() {
        this.groupState.clear();
        for (const group of groupItems(this.working, this.together)) {
            const first = group.items[0]?.item;
            const scale = typeof first?.scale === 'number' ? first.scale : 1;
            let opacity = 1;
            const face = (group.id === 'leftStick' || group.id === 'rightStick')
                ? first?.styles?.knob?.faceImage?.opacity
                : first?.styles?.default?.faceImage?.opacity;
            if (typeof face === 'number') {
                opacity = face;
            }
            this.groupState.set(group.id, { enabled: true, scale, opacity });
        }
    }

    private buildDialog() {
        const $fragment = CE('div', { class: 'bx-centered-dialog bx-touch-editor-dialog' },
            CE('div', { class: 'bx-dialog-title' },
                CE('p', false, t('touch-layout-editor')),
            ),
            CE('p', { class: 'bx-touch-editor-note' }, t('touch-layout-editor-note')),
            this.renderTogetherSwitch(),
            this.$zones = CE('div', { class: 'bx-touch-editor-zones' }),
            CE('div', { class: 'bx-dialog-actions' },
                createButton({
                    label: t('back'),
                    style: ButtonStyle.GHOST | ButtonStyle.FOCUSABLE,
                    onClick: () => this.onBack(),
                }),
                createButton({
                    label: t('reset'),
                    style: ButtonStyle.GHOST | ButtonStyle.FOCUSABLE,
                    onClick: () => this.onReset(),
                }),
                this.$btnDone = createButton({
                    label: t('done'),
                    style: ButtonStyle.PRIMARY | ButtonStyle.FOCUSABLE,
                    onClick: () => this.onDone(),
                }),
            ),
        );

        this.$container = $fragment;
        this.renderZones();
    }

    private renderTogetherSwitch(): HTMLElement {
        const $checkbox = CE('input', { type: 'checkbox' }) as HTMLInputElement;
        $checkbox.checked = this.together;
        $checkbox.addEventListener('click', () => {
            this.together = $checkbox.checked;
            this.initGroupState();
            this.renderZones();
        });
        return CE('label', { class: 'bx-touch-editor-together' },
            $checkbox,
            t('together'),
        );
    }

    private renderZones() {
        const groups = groupItems(this.working, this.together);
        const byZone = new Map<ZoneId, LayoutGroup[]>();
        for (const group of groups) {
            const list = byZone.get(group.zone) ?? [];
            list.push(group);
            byZone.set(group.zone, list);
        }

        // Rebuild the zones container from scratch.
        while (this.$zones.firstChild) {
            this.$zones.removeChild(this.$zones.firstChild);
        }

        for (const { id: zoneId, label } of ZONES) {
            const $zone = CE('div', {
                class: 'bx-touch-editor-zone',
                'data-zone': zoneId,
            },
                CE('div', { class: 'bx-touch-editor-zone-title' }, label),
            );

            for (const group of byZone.get(zoneId) ?? []) {
                $zone.appendChild(this.renderGroupChip(group));
            }

            this.$zones.appendChild($zone);
        }
    }

    private renderGroupChip(group: LayoutGroup): HTMLElement {
        const state = this.groupState.get(group.id) ?? { enabled: true, scale: 1, opacity: 1 };

        const $scaleValue = CE('span', { class: 'bx-touch-editor-value' }, `${Math.round(state.scale * 100)}%`);
        const $opacityValue = CE('span', { class: 'bx-touch-editor-value' }, `${Math.round(state.opacity * 100)}%`);

        const $enable = CE('input', { type: 'checkbox', title: t('enable') }) as HTMLInputElement;
        $enable.checked = state.enabled;
        $enable.addEventListener('click', e => {
            e.stopPropagation();
            this.onToggleGroup(group, $enable.checked);
        });

        const $scale = CE('input', {
            type: 'range',
            min: '0.6',
            max: '2.2',
            step: '0.1',
        }) as HTMLInputElement;
        $scale.value = String(state.scale);
        $scale.disabled = !state.enabled;
        $scale.addEventListener('input', () => {
            const scale = parseFloat($scale.value);
            state.scale = scale;
            $scaleValue.textContent = `${Math.round(scale * 100)}%`;
            applyGroupScale(this.working, group.id, scale, this.together);
            this.liveApply();
        });

        const $opacity = CE('input', {
            type: 'range',
            min: '0',
            max: '100',
            step: '5',
        }) as HTMLInputElement;
        $opacity.value = String(Math.round(state.opacity * 100));
        $opacity.disabled = !state.enabled;
        $opacity.addEventListener('input', () => {
            const opacity = parseInt($opacity.value, 10) / 100;
            state.opacity = opacity;
            $opacityValue.textContent = `${Math.round(opacity * 100)}%`;
            applyGroupOpacity(this.working, group.id, opacity, this.pristine, this.together);
            this.liveApply();
        });

        const $chip = CE('div', {
            class: `bx-touch-editor-chip${state.enabled ? '' : ' bx-touch-editor-chip-disabled'}`,
            'data-group': group.id,
        },
            CE('div', { class: 'bx-touch-editor-chip-header' },
                CE('span', { class: 'bx-touch-editor-chip-label' }, GROUP_LABELS[group.id]),
                $enable,
            ),
            CE('div', { class: 'bx-touch-editor-row' },
                CE('label', false, t('scale')),
                $scale,
                $scaleValue,
            ),
            CE('div', { class: 'bx-touch-editor-row' },
                CE('label', false, t('opacity')),
                $opacity,
                $opacityValue,
            ),
        );

        // Drag the chip by its header to move the group.
        const $header = $chip.querySelector('.bx-touch-editor-chip-header') as HTMLElement;
        $header.addEventListener('pointerdown', e => this.onDragStart(e as PointerEvent, group));
        return $chip;
    }

    private onToggleGroup(group: LayoutGroup, enabled: boolean) {
        const state = this.groupState.get(group.id);
        if (!state) {
            return;
        }
        state.enabled = enabled;

        if (!enabled) {
            // Stash the items (with their zone) so re-enabling
            // restores them where they were.
            const items = group.items.map(ref => ref.item);
            this.disabledStash.set(group.id, { zone: group.zone, items });
            removeGroup(this.working, group.id, this.together);
        } else {
            const stash = this.disabledStash.get(group.id);
            if (stash) {
                insertGroupItems(this.working, group.id, stash.zone, stash.items);
                this.disabledStash.delete(group.id);
            }
        }

        this.renderZones();
        this.liveApply();
    }

    private onDragStart(e: PointerEvent, group: LayoutGroup) {
        if ((e.target as HTMLElement).tagName === 'INPUT') {
            return;
        }
        e.preventDefault();

        const startX = e.clientX;
        const startY = e.clientY;
        let dragging = false;
        let $ghost: HTMLElement | null = null;

        const onMove = (ev: PointerEvent) => {
            if (!dragging && Math.hypot(ev.clientX - startX, ev.clientY - startY) < 8) {
                return;
            }
            if (!dragging) {
                dragging = true;
                $ghost = CE('div', { class: 'bx-touch-editor-ghost' }, GROUP_LABELS[group.id]);
                document.body.appendChild($ghost);
            }
            if ($ghost) {
                $ghost.style.left = `${ev.clientX + 12}px`;
                $ghost.style.top = `${ev.clientY + 12}px`;
            }
        };

        const onUp = (ev: PointerEvent) => {
            document.removeEventListener('pointermove', onMove);
            document.removeEventListener('pointerup', onUp);
            $ghost?.remove();

            if (!dragging) {
                return;
            }
            const $el = document.elementFromPoint(ev.clientX, ev.clientY)?.closest('.bx-touch-editor-zone') as HTMLElement | null;
            const zone = $el?.dataset.zone as ZoneId | undefined;
            if (zone && zone !== group.zone) {
                if (moveGroup(this.working, group.id, zone, this.together)) {
                    this.renderZones();
                    this.liveApply();
                }
            }
        };

        document.addEventListener('pointermove', onMove);
        document.addEventListener('pointerup', onUp);
    }

    private liveApply() {
        window.clearTimeout(this.liveTimer);
        this.liveTimer = window.setTimeout(() => {
            TouchController.showLayout({
                name: 'Lockhart Full Pad',
                author: t('custom'),
                content: this.working,
            }, 0, TouchController.CUSTOM_LAYOUT_ID);
        }, 200);
    }

    private onDone() {
        const titleId = TouchController.getXboxTitleId();
        if (titleId) {
            if (this.resetRequested) {
                TouchLayoutOverrides.delete(titleId);
            } else if (JSON.stringify(this.working) !== JSON.stringify(LOCKHART_FULL_PAD_LAYOUT)) {
                TouchLayoutOverrides.saveCustom(titleId, this.working);
            } else {
                // Edited back to the built-in: no override needed.
                TouchLayoutOverrides.delete(titleId);
            }
        }
        TouchController.applyCustomLayout(null, 0);
        this.hide();
    }

    private onBack() {
        // Discard every change: re-apply the layout the game had
        // when the editor opened (override / default / built-in).
        TouchController.applyCustomLayout(null, 0);
        this.hide();
    }

    private onReset() {
        this.working = deepClone(LOCKHART_FULL_PAD_LAYOUT);
        this.pristine = deepClone(this.working);
        this.resetRequested = true;
        this.disabledStash.clear();
        this.initGroupState();
        this.renderZones();
        this.liveApply();
    }

    getDialog(): NavigationDialog {
        return this;
    }

    getContent(): HTMLElement {
        return this.$container;
    }

    focusIfNeeded(): void {
        this.$btnDone?.focus();
    }
}
