/**
 * Touch-layout editor core (Build 3) — dependency-free, pure
 * layout manipulation, unit-tested with `bun test`.
 *
 * HONEST LIMIT, from the schema itself: Microsoft's touch-layout
 * schema has NO absolute x/y/size fields. Controls are placed by
 * the layout engine into zone clusters (left / right / upper,
 * each with inner / outer arrays), and the only size mechanism is
 * the per-item `scale` multiplier (0.8–2.2 in the wild). So this
 * editor moves controls between ZONES and resizes them with
 * `scale` — it cannot place a button at an exact pixel or dp.
 * The UI says so, and the Build 3 report says so plainly.
 *
 * Groups (the units the editor moves/scales/fades together):
 *   leftStick   — left joystick (+ leftThumb click)
 *   rightStick  — right joystick (+ rightThumb click)
 *   dPad        — directional pad (+ dPad* layer buttons)
 *   abxy        — A/B/X/Y (one chip while Together is on)
 *   bumpers     — LB / RB
 *   triggers    — LT / RT
 *   menuView    — Menu / View
 *   other       — anything unrecognised (never dropped)
 * With Together off, abxy splits into btnA / btnB / btnX / btnY.
 *
 * Opacity rules (verified against the 75 upstream layouts):
 *   - faceImage.opacity is set when the field already exists,
 *     or when the action is a verified icon value
 *     (gamepadA/B/X/Y, left/rightBumper, left/rightTrigger).
 *   - background.opacity, when present, is SCALED by the slider
 *     fraction relative to its pristine value (so the Lockhart
 *     0.2 green survives at 100% and fades with the slider).
 *   - a bare button gets the Lockhart green background at
 *     0.2 * fraction (menu/view included — 'menu'/'view' are
 *     never icon values in real layouts, so no faceImage value
 *     is invented for them).
 *   - joystick knobs use styles.knob.faceImage.opacity
 *     ('walk' / 'look' are the verified knob values).
 *   - the D-pad uses styles.default.faceImage.opacity
 *     ('dPad' is a verified faceImage value).
 */

export type ZoneId = 'left' | 'right' | 'upper';

export type GroupId =
    | 'leftStick' | 'rightStick' | 'dPad' | 'abxy'
    | 'bumpers' | 'triggers' | 'menuView' | 'other'
    | 'btnA' | 'btnB' | 'btnX' | 'btnY';

export const GROUP_LABELS: Record<GroupId, string> = {
    leftStick: 'Left stick',
    rightStick: 'Right stick',
    dPad: 'D-pad',
    abxy: 'ABXY',
    bumpers: 'Bumpers',
    triggers: 'Triggers',
    menuView: 'Menu / View',
    other: 'Other',
    btnA: 'A',
    btnB: 'B',
    btnX: 'X',
    btnY: 'Y',
};

/** A live reference to one item inside the layout content. */
export type ItemRef = {
    /** The array that holds the item (a zone section, or a row). */
    container: any[];
    /** Index inside that container. */
    index: number;
    /** The item object itself. */
    item: any;
};

export type LayoutGroup = {
    id: GroupId;
    zone: ZoneId;
    items: ItemRef[];
};

/** Actions whose faceImage value is verified in real layouts. */
const VERIFIED_ICON_ACTIONS = new Set([
    'gamepadA', 'gamepadB', 'gamepadX', 'gamepadY',
    'leftBumper', 'rightBumper', 'leftTrigger', 'rightTrigger',
]);

const ABXY_ACTIONS: Record<string, GroupId> = {
    gamepadA: 'btnA',
    gamepadB: 'btnB',
    gamepadX: 'btnX',
    gamepadY: 'btnY',
};

function detectGroup(item: any, together: boolean): GroupId | null {
    if (!item || typeof item !== 'object') {
        return null;
    }
    if (item.type === 'joystick' || item.type === 'touchpad') {
        const output = item.axis?.output;
        if (output === 'leftJoystick') {
            return 'leftStick';
        }
        if (output === 'rightJoystick') {
            return 'rightStick';
        }
        return 'other';
    }
    if (item.type === 'directionalPad') {
        return 'dPad';
    }
    if (item.type === 'button') {
        switch (item.action) {
            case 'gamepadA':
            case 'gamepadB':
            case 'gamepadX':
            case 'gamepadY':
                return together ? 'abxy' : ABXY_ACTIONS[item.action];
            case 'leftBumper':
            case 'rightBumper':
                return 'bumpers';
            case 'leftTrigger':
            case 'rightTrigger':
                return 'triggers';
            case 'menu':
            case 'view':
                return 'menuView';
            case 'leftThumb':
                return 'leftStick';
            case 'rightThumb':
                return 'rightStick';
            case 'dPadUp':
            case 'dPadDown':
            case 'dPadLeft':
            case 'dPadRight':
                return 'dPad';
            default:
                return 'other';
        }
    }
    return 'other';
}

/**
 * Walk every zone section (including nested row arrays) and
 * collect the groups present. `content` is the live working
 * copy — refs point into it, so mutations apply in place.
 */
export function groupItems(content: any, together = true): LayoutGroup[] {
    const byId = new Map<GroupId, LayoutGroup>();

    const visit = (container: any[], zone: ZoneId) => {
        for (let i = 0; i < container.length; i++) {
            const item = container[i];
            if (item === null || item === undefined) {
                continue;
            }
            if (Array.isArray(item)) {
                visit(item, zone);
                continue;
            }
            const id = detectGroup(item, together);
            if (!id) {
                continue;
            }
            let group = byId.get(id);
            if (!group) {
                group = { id, zone, items: [] };
                byId.set(id, group);
            }
            group.items.push({ container, index: i, item });
        }
    };

    for (const zone of ['left', 'right', 'upper'] as ZoneId[]) {
        const zoneContent = content?.[zone];
        if (!zoneContent || typeof zoneContent !== 'object') {
            continue;
        }
        for (const section of Object.keys(zoneContent)) {
            const arr = zoneContent[section];
            if (Array.isArray(arr)) {
                visit(arr, zone);
            }
        }
    }

    return [...byId.values()];
}

/** Where a group's items go when moved into a zone. */
function targetContainer(content: any, zone: ZoneId, groupId: GroupId): any[] {
    if (zone === 'upper') {
        content.upper = content.upper || {};
        content.upper.right = content.upper.right || [];
        return content.upper.right;
    }
    content[zone] = content[zone] || {};
    // Sticks live in the inner cluster; everything else outer.
    if (groupId === 'leftStick' || groupId === 'rightStick') {
        content[zone].inner = content[zone].inner || [];
        return content[zone].inner;
    }
    content[zone].outer = content[zone].outer || [];
    return content[zone].outer;
}

/** Move a group's items into another zone (in place). */
export function moveGroup(content: any, groupId: GroupId, zone: ZoneId, together = true): boolean {
    const groups = groupItems(content, together);
    const group = groups.find(g => g.id === groupId);
    if (!group || group.zone === zone) {
        return false;
    }

    // Remove from the old containers, highest index first so
    // earlier indices stay valid.
    const byContainer = new Map<any[], number[]>();
    for (const ref of group.items) {
        const list = byContainer.get(ref.container) ?? [];
        list.push(ref.index);
        byContainer.set(ref.container, list);
    }
    const items: any[] = [];
    for (const [container, indices] of byContainer) {
        indices.sort((a, b) => b - a);
        for (const i of indices) {
            items.unshift(container[i]);
            container.splice(i, 1);
        }
    }

    const target = targetContainer(content, zone, groupId);
    for (const item of items) {
        target.push(item);
    }
    return true;
}

/**
 * Insert previously-removed items back into a zone (in place).
 * Used by the editor's enable/disable toggle.
 */
export function insertGroupItems(content: any, groupId: GroupId, zone: ZoneId, items: any[]) {
    const target = targetContainer(content, zone, groupId);
    for (const item of items) {
        target.push(item);
    }
}

/** Remove a group's items from the layout (in place). */
export function removeGroup(content: any, groupId: GroupId, together = true): boolean {
    const groups = groupItems(content, together);
    const group = groups.find(g => g.id === groupId);
    if (!group) {
        return false;
    }
    const byContainer = new Map<any[], number[]>();
    for (const ref of group.items) {
        const list = byContainer.get(ref.container) ?? [];
        list.push(ref.index);
        byContainer.set(ref.container, list);
    }
    for (const [container, indices] of byContainer) {
        indices.sort((a, b) => b - a);
        for (const i of indices) {
            container.splice(i, 1);
        }
    }
    return true;
}

/** Set a group's `scale` (1.0 removes the field). */
export function applyGroupScale(content: any, groupId: GroupId, scale: number, together = true) {
    const groups = groupItems(content, together);
    const group = groups.find(g => g.id === groupId);
    if (!group) {
        return;
    }
    for (const { item } of group.items) {
        if (scale === 1) {
            delete item.scale;
        } else {
            item.scale = Math.round(scale * 100) / 100;
        }
    }
}

function ensureDefaultStyles(item: any): any {
    item.styles = item.styles || {};
    item.styles.default = item.styles.default || {};
    return item.styles.default;
}

/**
 * Set a group's opacity (0..1). `pristine` is the layout as it
 * was when the editor opened, used to read each background's
 * original opacity so repeated slider moves don't compound.
 */
export function applyGroupOpacity(content: any, groupId: GroupId, opacity: number, pristine: any, together = true) {
    const groups = groupItems(content, together);
    const pristineGroups = groupItems(pristine, together);
    const group = groups.find(g => g.id === groupId);
    const pristineGroup = pristineGroups.find(g => g.id === groupId);
    if (!group) {
        return;
    }

    const fraction = Math.max(0, Math.min(1, opacity));

    group.items.forEach((ref, i) => {
        const item = ref.item;
        const pristineItem = pristineGroup?.items[i]?.item;

        if (item.type === 'joystick' || item.type === 'touchpad') {
            // Knob face opacity ('walk' / 'look' are the verified
            // knob values for left / right).
            item.styles = item.styles || {};
            item.styles.knob = item.styles.knob || {};
            const knobFace = item.styles.knob.faceImage || {
                type: 'icon',
                value: groupId === 'leftStick' ? 'walk' : 'look',
            };
            knobFace.opacity = fraction;
            item.styles.knob.faceImage = knobFace;
            return;
        }

        if (item.type === 'directionalPad') {
            const def = ensureDefaultStyles(item);
            const face = def.faceImage || { type: 'icon', value: 'dPad' };
            face.opacity = fraction;
            def.faceImage = face;
            if (def.background) {
                const orig = pristineItem?.styles?.default?.background?.opacity ?? 1;
                def.background.opacity = Math.round(orig * fraction * 100) / 100;
            }
            return;
        }

        if (item.type === 'button') {
            const def = ensureDefaultStyles(item);
            // Face glyph: only when the field already exists, or
            // the action is a verified icon value.
            if (def.faceImage) {
                def.faceImage.opacity = fraction;
            } else if (VERIFIED_ICON_ACTIONS.has(item.action)) {
                def.faceImage = { type: 'icon', value: item.action, opacity: fraction };
            }
            // Background: scale the pristine opacity, or create
            // the Lockhart green for a bare button.
            if (def.background) {
                const orig = pristineItem?.styles?.default?.background?.opacity ?? 1;
                def.background.opacity = Math.round(orig * fraction * 100) / 100;
            } else {
                def.background = {
                    type: 'color',
                    value: '#107C10',
                    opacity: Math.round(0.2 * fraction * 100) / 100,
                };
            }
            return;
        }
    });
}
