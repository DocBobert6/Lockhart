/**
 * Lockhart Build 4 — CRT / Tube core.
 *
 * Pure geometry, preset and pill math for the TubePlay CRT merge.
 * No DOM, no stream, no prefs: everything here is unit-tested with
 * `bun test` (crt-core.test.ts) and consumed by crt.ts.
 */

export type CrtAspect = 'off' | '4:3' | '16:10';
export type CrtPresetId = 'trinitron' | 'shadow-mask' | 'pc-monitor';

/** Mask geometry the shader draws: 0 aperture grille, 1 shadow
 *  mask (delta triads), 2 slot mask (finer, PC-monitor style). */
export type CrtMaskType = 0 | 1 | 2;

export interface CrtPreset {
    id: CrtPresetId;
    maskType: CrtMaskType;
    /** Virtual tube lines the beam grid is drawn on. */
    virtLines: number;
    /** Horizontal softness of the beam (composite-ish on older sets). */
    softness: number;
    vignette: number;
    // Slider defaults, all 0..100 except gamma (50..150, %).
    mask: number;
    curvature: number;
    scanlines: number;
    bloom: number;
    gamma: number;
    /** 0 = warm, 50 = neutral (~6500K), 100 = cool (~9300K). */
    temperature: number;
    overscan: number;
}

/**
 * Shader v2 presets. The Trinitron is the 2002 flat aperture-grille
 * set TubePlay was tuned as; the shadow-mask set is an older, rounder,
 * warmer consumer tube; the PC monitor is finer, flatter and cooler
 * with a 720-line grid.
 */
export const CRT_PRESETS: Record<CrtPresetId, CrtPreset> = {
    'trinitron': {
        id: 'trinitron',
        maskType: 0,
        virtLines: 480,
        softness: 0.35,
        vignette: 0.22,
        mask: 55,
        curvature: 25,
        scanlines: 55,
        bloom: 35,
        gamma: 100,
        temperature: 50,
        overscan: 30,
    },
    'shadow-mask': {
        id: 'shadow-mask',
        maskType: 1,
        virtLines: 480,
        softness: 0.65,
        vignette: 0.34,
        mask: 70,
        curvature: 55,
        scanlines: 65,
        bloom: 45,
        gamma: 105,
        temperature: 42,
        overscan: 45,
    },
    'pc-monitor': {
        id: 'pc-monitor',
        maskType: 2,
        virtLines: 720,
        softness: 0.15,
        vignette: 0.12,
        mask: 35,
        curvature: 5,
        scanlines: 25,
        bloom: 15,
        gamma: 95,
        temperature: 62,
        overscan: 0,
    },
};

export const CRT_PRESET_IDS = Object.keys(CRT_PRESETS) as CrtPresetId[];

export function getCrtPreset(id: string): CrtPreset {
    return CRT_PRESETS[id as CrtPresetId] ?? CRT_PRESETS['trinitron'];
}

/** Target picture aspect, or 0 when CRT aspect is off. */
export function crtTargetAspect(aspect: CrtAspect): number {
    if (aspect === '4:3') {
        return 4 / 3;
    }
    if (aspect === '16:10') {
        return 16 / 10;
    }
    return 0;
}

export interface CrtBox {
    left: number;
    top: number;
    width: number;
    height: number;
}

/**
 * Centred picture box inside the full-screen viewport. The viewport
 * itself never shrinks, so Xbox touch controls stay at the phone's
 * edges; only the re-rendered picture is boxed. Aspect off + shader
 * on fills the viewport (CRT look, no boxing).
 */
export function crtBoxRect(viewW: number, viewH: number, aspect: CrtAspect): CrtBox {
    const target = crtTargetAspect(aspect);
    if (!target) {
        return { left: 0, top: 0, width: viewW, height: viewH };
    }
    let width = viewH * target;
    let height = viewH;
    if (width > viewW) {
        width = viewW;
        height = viewW / target;
    }
    return {
        left: (viewW - width) / 2,
        top: (viewH - height) / 2,
        width,
        height,
    };
}

/**
 * Horizontal source mapping (centre + half-width, in UV) for the
 * smart hybrid:
 * - Pillarboxed content (detected symmetric black bars) is cropped
 *   exactly — correct geometry, no distortion — unless the content
 *   is still wider than the box, in which case the hybrid applies
 *   within the content.
 * - Full-frame content blends geometrically between pure crop
 *   (blend 0) and pure squeeze (blend 1); the default even split
 *   (0.5) shows a ~1.54:1 region in a 4:3 box, losing ~6.7% a side
 *   and squeezing ~13% instead of 12.5% / 25% for the extremes.
 */
export function crtMapX(
    srcAspect: number,
    aspect: CrtAspect,
    blend01: number,
    contentAspect: number,
): [number, number] {
    const target = crtTargetAspect(aspect);
    if (!target || srcAspect <= 0) {
        return [0.5, 0.5];
    }
    const blend = Math.max(0, Math.min(1, blend01));

    if (contentAspect > 0.5 && contentAspect < srcAspect - 0.05) {
        if (contentAspect <= target) {
            return [0.5, (contentAspect / srcAspect) / 2];
        }
        const region = Math.exp(
            Math.log(target) + (Math.log(contentAspect) - Math.log(target)) * blend,
        );
        return [0.5, (region / srcAspect) / 2];
    }

    const region = Math.exp(
        Math.log(target) + (Math.log(srcAspect) - Math.log(target)) * blend,
    );
    return [0.5, (region / srcAspect) / 2];
}

/**
 * Pillarbox detection over a thumbnail's per-column darkness.
 * `darkColumns[x]` says whether column x is near-black. Returns the
 * content aspect when symmetric bars are found, else 0. Kept pure so
 * the symmetry rules are testable without a video element.
 */
export function crtContentAspectFromBars(
    darkColumns: boolean[],
    srcAspect: number,
): number {
    const n = darkColumns.length;
    if (!n || srcAspect <= 0) {
        return 0;
    }
    const maxBar = Math.floor(n * 0.42);
    let left = 0;
    while (left < maxBar && darkColumns[left]) {
        left++;
    }
    let right = 0;
    while (right < maxBar && darkColumns[n - 1 - right]) {
        right++;
    }
    // Require real bars on both sides, roughly symmetric (a dark
    // scene edge on one side must not trigger an exact crop).
    const minBar = Math.max(2, Math.floor(n * 0.04));
    const tolerance = Math.max(2, Math.floor(n * 0.04));
    if (left > minBar && right > minBar && Math.abs(left - right) <= tolerance) {
        return srcAspect * (1 - left / n - right / n);
    }
    return 0;
}

/** Internal canvas size: performance-capped, aspect-true. */
export function crtCanvasSize(
    box: CrtBox,
    aspect: CrtAspect,
    devicePixelRatio: number,
): { width: number; height: number } {
    const dpr = Math.min(Math.max(devicePixelRatio || 1, 1), 2);
    const width = Math.max(2, Math.min(Math.round(box.width * dpr), 1280));
    const target = crtTargetAspect(aspect);
    const height = target
        ? Math.max(2, Math.round(width / target))
        : Math.max(2, Math.min(Math.round(box.height * dpr), 1280));
    return { width, height };
}

/* ---- Shortcut pill -------------------------------------------------
 * Position is persisted as viewport fractions (centre point) so it
 * survives rotation/resize; size as a percentage of the base pill.
 */

export interface PillState {
    /** Centre x as a viewport fraction, 0..1. */
    x: number;
    /** Centre y as a viewport fraction, 0..1. */
    y: number;
    /** Size percent, 50..200. */
    size: number;
    /** Opacity percent, 20..100. */
    opacity: number;
}

export const PILL_BASE_WIDTH = 64;
export const PILL_BASE_HEIGHT = 34;

export function clampPill(state: PillState, viewW: number, viewH: number): PillState {
    const size = Math.max(50, Math.min(200, state.size));
    const opacity = Math.max(20, Math.min(100, state.opacity));
    const halfW = viewW > 0 ? (PILL_BASE_WIDTH * size / 100) / 2 / viewW : 0;
    const halfH = viewH > 0 ? (PILL_BASE_HEIGHT * size / 100) / 2 / viewH : 0;
    return {
        x: Math.max(halfW, Math.min(1 - halfW, state.x)),
        y: Math.max(halfH, Math.min(1 - halfH, state.y)),
        size,
        opacity,
    };
}

/** Drag vs tap: a press that barely moves and lifts quickly is a tap
 *  (opens the quick panel); anything else was a drag. */
export function isPillTap(dxPx: number, dyPx: number, durationMs: number): boolean {
    return Math.hypot(dxPx, dyPx) < 8 && durationMs < 400;
}

/** Resize grip drag: horizontal travel scales the pill. */
export function pillSizeFromGrip(startSize: number, dxPx: number): number {
    return Math.max(50, Math.min(200, Math.round(startSize + dxPx * 0.6)));
}

/**
 * Stacking order while CRT is active (Build 4.1). Device proof
 * 2026-12-13 (GTA IV): Microsoft's touch controls rendered UNDER
 * the CRT picture — left stick and X button half-hidden behind
 * the box edges. The TAK container is therefore raised above
 * the CRT canvas/overlay, but stays below the CRT pill/panel
 * and the settings dialog.
 */
export const CRT_Z = {
    video: 89,
    canvas: 90,
    overlay: 91,
    touchControls: 200,
    pill: 990,
    panel: 995,
} as const;
