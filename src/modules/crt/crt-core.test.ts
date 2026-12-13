/**
 * Lockhart Build 4 — unit tests for the CRT / Tube core.
 * Pure geometry, presets and pill math; no DOM, no stream.
 * Run with: bun test
 */
import { describe, test, expect } from 'bun:test';
import {
    CRT_PRESETS,
    CRT_PRESET_IDS,
    clampPill,
    crtBoxRect,
    crtCanvasSize,
    crtContentAspectFromBars,
    crtMapX,
    crtTargetAspect,
    getCrtPreset,
    isPillTap,
    pillSizeFromGrip,
    CRT_Z,
} from './crt-core';

describe('crt presets', () => {
    test('three presets with distinct mask geometry', () => {
        expect(CRT_PRESET_IDS).toEqual(['trinitron', 'shadow-mask', 'pc-monitor']);
        expect(CRT_PRESETS['trinitron'].maskType).toBe(0);
        expect(CRT_PRESETS['shadow-mask'].maskType).toBe(1);
        expect(CRT_PRESETS['pc-monitor'].maskType).toBe(2);
    });

    test('preset characters: flat neutral Trinitron, round warm shadow mask, fine cool monitor', () => {
        const tri = CRT_PRESETS['trinitron'];
        const shadow = CRT_PRESETS['shadow-mask'];
        const pc = CRT_PRESETS['pc-monitor'];
        expect(shadow.curvature).toBeGreaterThan(tri.curvature);
        expect(tri.curvature).toBeGreaterThan(pc.curvature);
        expect(shadow.temperature).toBeLessThan(tri.temperature);
        expect(pc.temperature).toBeGreaterThan(tri.temperature);
        expect(pc.virtLines).toBe(720);
        expect(tri.virtLines).toBe(480);
        expect(pc.overscan).toBe(0);
    });

    test('all slider defaults are in range', () => {
        for (const preset of Object.values(CRT_PRESETS)) {
            for (const key of ['mask', 'curvature', 'scanlines', 'bloom', 'temperature', 'overscan'] as const) {
                expect(preset[key]).toBeGreaterThanOrEqual(0);
                expect(preset[key]).toBeLessThanOrEqual(100);
            }
            expect(preset.gamma).toBeGreaterThanOrEqual(50);
            expect(preset.gamma).toBeLessThanOrEqual(150);
        }
    });

    test('unknown preset falls back to Trinitron', () => {
        expect(getCrtPreset('nope').id).toBe('trinitron');
        expect(getCrtPreset('shadow-mask').id).toBe('shadow-mask');
    });
});

describe('crt geometry', () => {
    test('target aspects', () => {
        expect(crtTargetAspect('4:3')).toBeCloseTo(4 / 3);
        expect(crtTargetAspect('16:10')).toBeCloseTo(1.6);
        expect(crtTargetAspect('off')).toBe(0);
    });

    test('4:3 box is centred with pillarbox room on a wide phone', () => {
        const box = crtBoxRect(1600, 720, '4:3');
        expect(box.height).toBe(720);
        expect(box.width).toBeCloseTo(960);
        expect(box.left).toBeCloseTo(320);
        expect(box.top).toBe(0);
    });

    test('16:10 box on a wide phone', () => {
        const box = crtBoxRect(1600, 720, '16:10');
        expect(box.width).toBeCloseTo(1152);
        expect(box.left).toBeCloseTo(224);
    });

    test('box fits width when the viewport is narrow', () => {
        const box = crtBoxRect(800, 720, '4:3');
        expect(box.width).toBe(800);
        expect(box.height).toBeCloseTo(600);
        expect(box.top).toBeCloseTo(60);
    });

    test('aspect off fills the viewport (shader-only mode)', () => {
        expect(crtBoxRect(1600, 720, 'off')).toEqual({ left: 0, top: 0, width: 1600, height: 720 });
    });

    test('canvas size is performance-capped and aspect-true', () => {
        const box = crtBoxRect(2400, 1080, '4:3');
        const size = crtCanvasSize(box, '4:3', 3);
        expect(size.width).toBe(1280);
        expect(size.height).toBe(960);
    });
});

describe('smart hybrid mapping', () => {
    const src = 16 / 9;

    test('pure crop (blend 0) shows exactly the 4:3 region', () => {
        const [centre, half] = crtMapX(src, '4:3', 0, 0);
        expect(centre).toBe(0.5);
        expect(half * 2 * src).toBeCloseTo(4 / 3);
    });

    test('pure squeeze (blend 1) shows the whole frame', () => {
        const [, half] = crtMapX(src, '4:3', 1, 0);
        expect(half).toBeCloseTo(0.5);
    });

    test('even split (blend 0.5) shows a ~1.54:1 region', () => {
        const [, half] = crtMapX(src, '4:3', 0.5, 0);
        expect(half * 2 * src).toBeCloseTo(1.5396, 3);
        // ~6.7% lost per side, not the 12.5% of pure crop.
        expect(0.5 - half).toBeCloseTo(0.067, 2);
    });

    test('pillarboxed 4:3 content in a 16:9 stream is cropped exactly', () => {
        const [, half] = crtMapX(src, '4:3', 0.5, 4 / 3);
        expect(half * 2 * src).toBeCloseTo(4 / 3);
    });

    test('content wider than the box still gets the hybrid', () => {
        // 16:10 content pillarboxed in 16:9, shown in 4:3.
        const [, half] = crtMapX(src, '4:3', 0, 1.6);
        expect(half * 2 * src).toBeCloseTo(4 / 3);
        const [, halfSqueeze] = crtMapX(src, '4:3', 1, 1.6);
        expect(halfSqueeze * 2 * src).toBeCloseTo(1.6);
    });

    test('aspect off maps the whole frame', () => {
        expect(crtMapX(src, 'off', 0.5, 0)).toEqual([0.5, 0.5]);
    });

    test('blend is clamped', () => {
        expect(crtMapX(src, '4:3', 5, 0)[1]).toBeCloseTo(0.5);
        expect(crtMapX(src, '4:3', -5, 0)[1] * 2 * src).toBeCloseTo(4 / 3);
    });
});

describe('pillarbox detection', () => {
    function columns(left: number, right: number, n = 96): boolean[] {
        const cols = new Array(n).fill(false);
        for (let i = 0; i < left; i++) cols[i] = true;
        for (let i = 0; i < right; i++) cols[n - 1 - i] = true;
        return cols;
    }

    test('symmetric bars give the content aspect', () => {
        // 12/96 bars each side of a 16:9 stream -> 4:3 content.
        expect(crtContentAspectFromBars(columns(12, 12), 16 / 9)).toBeCloseTo(4 / 3, 2);
    });

    test('no bars means full frame', () => {
        expect(crtContentAspectFromBars(columns(0, 0), 16 / 9)).toBe(0);
    });

    test('one-sided darkness does not trigger', () => {
        expect(crtContentAspectFromBars(columns(20, 0), 16 / 9)).toBe(0);
    });

    test('asymmetric bars do not trigger', () => {
        expect(crtContentAspectFromBars(columns(20, 6), 16 / 9)).toBe(0);
    });

    test('hairline bars do not trigger', () => {
        expect(crtContentAspectFromBars(columns(2, 2), 16 / 9)).toBe(0);
    });
});

describe('shortcut pill', () => {
    test('clamp keeps the pill on screen and in range', () => {
        const clamped = clampPill({ x: 2, y: -1, size: 500, opacity: 5 }, 1600, 720);
        expect(clamped.size).toBe(200);
        expect(clamped.opacity).toBe(20);
        expect(clamped.x).toBeLessThan(1);
        expect(clamped.x).toBeGreaterThan(0.9);
        expect(clamped.y).toBeGreaterThan(0);
        expect(clamped.y).toBeLessThan(0.1);
    });

    test('clamp leaves a sane pill alone', () => {
        const state = { x: 0.5, y: 0.08, size: 100, opacity: 85 };
        expect(clampPill(state, 1600, 720)).toEqual(state);
    });

    test('tap vs drag discrimination', () => {
        expect(isPillTap(2, 3, 150)).toBe(true);
        expect(isPillTap(40, 0, 150)).toBe(false);
        expect(isPillTap(2, 3, 900)).toBe(false);
    });

    test('grip resize scales and clamps', () => {
        expect(pillSizeFromGrip(100, 50)).toBe(130);
        expect(pillSizeFromGrip(100, -500)).toBe(50);
        expect(pillSizeFromGrip(190, 500)).toBe(200);
    });
});

describe('crt stacking order (Build 4.1 touch controls draw over)', () => {
    test('touch controls above CRT canvas/overlay, below pill/panel', () => {
        expect(CRT_Z.touchControls).toBeGreaterThan(CRT_Z.canvas);
        expect(CRT_Z.touchControls).toBeGreaterThan(CRT_Z.overlay);
        expect(CRT_Z.touchControls).toBeLessThan(CRT_Z.pill);
        expect(CRT_Z.pill).toBeLessThan(CRT_Z.panel);
        expect(CRT_Z.video).toBeLessThan(CRT_Z.canvas);
    });
});
