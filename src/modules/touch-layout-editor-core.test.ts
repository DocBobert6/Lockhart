/**
 * Lockhart Build 3 — unit tests for the touch-layout editor
 * core. Pure layout manipulation, no DOM, no stream.
 * Run with: bun test
 */
import { describe, test, expect } from 'bun:test';
import {
    groupItems,
    moveGroup,
    removeGroup,
    applyGroupScale,
    applyGroupOpacity,
} from './touch-layout-editor-core';
import { LOCKHART_FULL_PAD_LAYOUT } from '../assets/touch-layouts/lockhart-full-pad';

function freshLayout() {
    return JSON.parse(JSON.stringify(LOCKHART_FULL_PAD_LAYOUT));
}

describe('touch-layout-editor-core', () => {
    test('groups the Lockhart full pad into the expected groups and zones', () => {
        const groups = groupItems(freshLayout());
        const byId = new Map(groups.map(g => [g.id, g]));

        expect(byId.get('leftStick')?.zone).toBe('left');
        expect(byId.get('leftStick')?.items.length).toBe(2); // joystick + leftThumb
        expect(byId.get('rightStick')?.zone).toBe('right');
        expect(byId.get('rightStick')?.items.length).toBe(2); // joystick + rightThumb
        expect(byId.get('dPad')?.zone).toBe('left');
        expect(byId.get('abxy')?.zone).toBe('right');
        expect(byId.get('abxy')?.items.length).toBe(4);
        expect(byId.get('bumpers')?.items.length).toBe(2);
        expect(byId.get('triggers')?.items.length).toBe(2);
        expect(byId.get('menuView')?.zone).toBe('upper');
        expect(byId.get('menuView')?.items.length).toBe(2);
    });

    test('Together off splits ABXY into four groups', () => {
        const groups = groupItems(freshLayout(), false);
        const ids = groups.map(g => g.id);
        expect(ids).toContain('btnA');
        expect(ids).toContain('btnB');
        expect(ids).toContain('btnX');
        expect(ids).toContain('btnY');
        expect(ids).not.toContain('abxy');
    });

    test('moveGroup relocates a group into another zone', () => {
        const layout = freshLayout();
        expect(moveGroup(layout, 'abxy', 'left')).toBe(true);

        const groups = groupItems(layout);
        const abxy = groups.find(g => g.id === 'abxy');
        expect(abxy?.zone).toBe('left');
        expect(abxy?.items.length).toBe(4);
        // The buttons now live in the left zone's outer array.
        expect(layout.left.outer.some((i: any) => i?.action === 'gamepadA')).toBe(true);
        expect(layout.right.inner.some((i: any) => i?.action === 'gamepadA')).toBe(false);
    });

    test('moveGroup to the same zone is a no-op', () => {
        const layout = freshLayout();
        expect(moveGroup(layout, 'abxy', 'right')).toBe(false);
    });

    test('applyGroupScale sets scale, and 1.0 removes it', () => {
        const layout = freshLayout();
        applyGroupScale(layout, 'abxy', 1.5);
        const abxy = groupItems(layout).find(g => g.id === 'abxy')!;
        for (const { item } of abxy.items) {
            expect(item.scale).toBe(1.5);
        }

        applyGroupScale(layout, 'abxy', 1);
        for (const { item } of groupItems(layout).find(g => g.id === 'abxy')!.items) {
            expect(item.scale).toBeUndefined();
        }
    });

    test('applyGroupOpacity scales the Lockhart background from its pristine value', () => {
        const layout = freshLayout();
        const pristine = freshLayout();
        applyGroupOpacity(layout, 'abxy', 0.5, pristine);

        const abxy = groupItems(layout).find(g => g.id === 'abxy')!;
        for (const { item } of abxy.items) {
            // Pristine background opacity 0.2, halved by the slider.
            expect(item.styles.default.background.opacity).toBe(0.1);
            // Face glyph uses the verified icon value for the action.
            expect(item.styles.default.faceImage.value).toBe(item.action);
            expect(item.styles.default.faceImage.opacity).toBe(0.5);
        }
    });

    test('applyGroupOpacity never invents a faceImage value for menu/view', () => {
        const layout = freshLayout();
        const pristine = freshLayout();
        applyGroupOpacity(layout, 'menuView', 0.5, pristine);

        const menuView = groupItems(layout).find(g => g.id === 'menuView')!;
        for (const { item } of menuView.items) {
            expect(item.styles.default.faceImage).toBeUndefined();
            // Bare buttons get the Lockhart green background instead.
            expect(item.styles.default.background.value).toBe('#107C10');
            expect(item.styles.default.background.opacity).toBe(0.1);
        }
    });

    test('applyGroupOpacity fades a joystick knob', () => {
        const layout = freshLayout();
        const pristine = freshLayout();
        applyGroupOpacity(layout, 'leftStick', 0.5, pristine);

        const stick = groupItems(layout).find(g => g.id === 'leftStick')!;
        const joystick = stick.items.find(({ item }) => item.type === 'joystick')!;
        expect(joystick.item.styles.knob.faceImage.value).toBe('walk');
        expect(joystick.item.styles.knob.faceImage.opacity).toBe(0.5);
    });

    test('removeGroup drops the group and nothing else', () => {
        const layout = freshLayout();
        expect(removeGroup(layout, 'dPad')).toBe(true);
        expect(groupItems(layout).some(g => g.id === 'dPad')).toBe(false);
        // Everything else survives.
        expect(groupItems(layout).length).toBe(6);
    });
});
