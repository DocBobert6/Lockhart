/**
 * Lockhart Build 4 — CRT / Tube module (TubePlay merge, Build A).
 *
 * The page viewport stays full-screen so Xbox touch controls stay at
 * the phone's edges; only the stream picture is re-rendered, into a
 * centred 4:3 / 16:10 box (or full-screen for shader-only), through
 * a WebGL CRT shader. Smart hybrid crop/squeeze, pillarbox exact
 * crop, panorama option. CSS squeeze + mask overlay fallback if
 * WebGL frame copy fails.
 *
 * Conflict rule: CRT replaces Clarity boost while active — the
 * clarity canvas player is hidden and never runs alongside; the
 * settings UI names this. Overlay choice / editor is Build B.
 */
import { StreamPref } from "@/enums/pref-keys";
import { getStreamPref, setStreamPref } from "@/utils/pref-utils";
import { STATES } from "@/utils/global";
import { BxLogger } from "@/utils/bx-logger";
import { t } from "@/utils/translation";
import {
    clampPill,
    crtBoxRect,
    crtCanvasSize,
    crtContentAspectFromBars,
    crtMapX,
    crtTargetAspect,
    getCrtPreset,
    isPillTap,
    pillSizeFromGrip,
    PILL_BASE_HEIGHT,
    CRT_Z,
    PILL_BASE_WIDTH,
    type CrtAspect,
    type PillState,
} from "./crt-core";

const VERT = `
attribute vec2 aPos;
varying vec2 vUv;
void main() {
    vUv = aPos * 0.5 + 0.5;
    gl_Position = vec4(aPos, 0.0, 1.0);
}
`;

/**
 * Shader v2: one pass, richer than TubePlay's. Preset-driven mask
 * geometry (aperture grille / shadow-mask delta triads / slot mask),
 * barrel curvature, overscan, panorama, horizontal beam softness,
 * multi-tap bloom, brightness-dependent scanline beam profile on the
 * virtual tube grid, colour temperature, gamma and vignette.
 * Slider uniforms arrive normalised 0..1 (gamma as an exponent).
 */
const FRAG = `
precision highp float;
varying vec2 vUv;
uniform sampler2D uTex;
uniform vec2 uVirtSize;
uniform vec2 uMapX;
uniform float uTime;
uniform float uEnabled;
uniform float uPanorama;
uniform float uMaskType;
uniform float uMask;
uniform float uCurvature;
uniform float uScanlines;
uniform float uBloom;
uniform float uGamma;
uniform float uTemperature;
uniform float uOverscan;
uniform float uSoftness;
uniform float uVignette;

vec3 fetchLin(vec2 uv) {
    vec3 c = texture2D(uTex, clamp(uv, 0.001, 0.999)).rgb;
    return pow(c, vec3(2.2));
}
float hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}
void main() {
    vec2 c = vUv * 2.0 - 1.0;
    float curve = uCurvature * 0.045;
    c *= vec2(1.0 + c.y * c.y * curve, 1.0 + c.x * c.x * curve * 1.4);
    vec2 w = c * 0.5 + 0.5;
    if (w.x < 0.0 || w.x > 1.0 || w.y < 0.0 || w.y > 1.0) {
        gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0);
        return;
    }
    w = 0.5 + (w - 0.5) * (1.0 + uOverscan * 0.05);
    float tx = w.x * 2.0 - 1.0;
    if (uPanorama > 0.5) {
        tx = mix(tx, sign(tx) * pow(abs(tx), 2.2), 0.35);
    }
    vec2 src = vec2(uMapX.x + tx * uMapX.y, w.y);

    if (uEnabled < 0.5) {
        gl_FragColor = vec4(texture2D(uTex, clamp(src, 0.001, 0.999)).rgb, 1.0);
        return;
    }

    float dx = 1.0 / uVirtSize.x;
    float soft = mix(0.15, 0.5, uSoftness);
    vec3 col = fetchLin(src) * (1.0 - soft)
             + fetchLin(src + vec2(dx, 0.0)) * soft * 0.5
             + fetchLin(src - vec2(dx, 0.0)) * soft * 0.5;
    float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));

    vec3 blur = fetchLin(src + vec2(dx * 3.0, 0.0))
              + fetchLin(src - vec2(dx * 3.0, 0.0))
              + fetchLin(src + vec2(0.0, 1.5 / uVirtSize.y))
              + fetchLin(src - vec2(0.0, 1.5 / uVirtSize.y))
              + fetchLin(src + vec2(dx * 6.0, 0.0))
              + fetchLin(src - vec2(dx * 6.0, 0.0));
    blur /= 6.0;
    col += max(blur - 0.45, 0.0) * uBloom * 1.4;

    float beam = src.y * uVirtSize.y;
    float scanAmt = uScanlines * mix(0.75, 0.3, clamp(lum, 0.0, 1.0));
    float scan = 1.0 - scanAmt * (0.5 - 0.5 * cos(beam * 6.2831853));
    col *= scan;

    float tri;
    if (uMaskType < 0.5) {
        tri = mod(gl_FragCoord.x, 3.0);
    } else if (uMaskType < 1.5) {
        tri = mod(gl_FragCoord.x + mod(floor(gl_FragCoord.y / 2.0), 2.0) * 1.5, 3.0);
    } else {
        tri = mod(gl_FragCoord.x + mod(floor(gl_FragCoord.y / 3.0), 2.0), 3.0);
    }
    vec3 mask = vec3(0.72);
    if (tri < 1.0) { mask.r = 1.0; }
    else if (tri < 2.0) { mask.g = 1.0; }
    else { mask.b = 1.0; }
    col *= mix(vec3(1.0), mask, uMask);

    float temp = uTemperature * 2.0 - 1.0;
    col *= vec3(1.0 - temp * 0.10, 1.0, 1.0 + temp * 0.14);

    float g = dot(col, vec3(0.2126, 0.7152, 0.0722));
    col = mix(vec3(g), col, 1.08) * 1.18;

    float vig = 1.0 - uVignette * pow(length(vUv - 0.5) * 1.35, 2.4);
    col *= vig;

    col = pow(max(col, 0.0), vec3(uGamma));
    col += (hash(gl_FragCoord.xy + fract(uTime)) - 0.5) * 0.012;
    col *= 1.0 + 0.004 * sin(uTime * 376.99);
    gl_FragColor = vec4(col, 1.0);
}
`;

interface CrtConfig {
    aspect: CrtAspect;
    blend: number;
    panorama: boolean;
    shader: boolean;
    presetId: string;
    mask: number;
    curvature: number;
    scanlines: number;
    bloom: number;
    gamma: number;
    temperature: number;
    overscan: number;
}

function readConfig(): CrtConfig {
    return {
        aspect: getStreamPref(StreamPref.CRT_ASPECT) as CrtAspect,
        blend: getStreamPref(StreamPref.CRT_BLEND) / 100,
        panorama: getStreamPref(StreamPref.CRT_PANORAMA),
        shader: getStreamPref(StreamPref.CRT_SHADER),
        presetId: getStreamPref(StreamPref.CRT_PRESET),
        mask: getStreamPref(StreamPref.CRT_MASK) / 100,
        curvature: getStreamPref(StreamPref.CRT_CURVATURE) / 100,
        scanlines: getStreamPref(StreamPref.CRT_SCANLINES) / 100,
        bloom: getStreamPref(StreamPref.CRT_BLOOM) / 100,
        gamma: getStreamPref(StreamPref.CRT_GAMMA) / 100,
        temperature: getStreamPref(StreamPref.CRT_TEMPERATURE) / 100,
        overscan: getStreamPref(StreamPref.CRT_OVERSCAN) / 100,
    };
}

/** Choosing a preset rewrites the sliders to its defaults. */
export function applyCrtPreset() {
    const preset = getCrtPreset(getStreamPref(StreamPref.CRT_PRESET));
    setStreamPref(StreamPref.CRT_MASK, preset.mask, 'ui');
    setStreamPref(StreamPref.CRT_CURVATURE, preset.curvature, 'ui');
    setStreamPref(StreamPref.CRT_SCANLINES, preset.scanlines, 'ui');
    setStreamPref(StreamPref.CRT_BLOOM, preset.bloom, 'ui');
    setStreamPref(StreamPref.CRT_GAMMA, preset.gamma, 'ui');
    setStreamPref(StreamPref.CRT_TEMPERATURE, preset.temperature, 'ui');
    setStreamPref(StreamPref.CRT_OVERSCAN, preset.overscan, 'ui');
}

export class CrtModule {
    private static instance: CrtModule;
    public static getInstance = () => CrtModule.instance ?? (CrtModule.instance = new CrtModule());

    private started = false;
    private video: HTMLVideoElement | null = null;
    private canvas: HTMLCanvasElement | null = null;
    private overlay: HTMLDivElement | null = null;
    private gl: WebGLRenderingContext | null = null;
    private prog: WebGLProgram | null = null;
    private tex: WebGLTexture | null = null;
    private uniforms: Record<string, WebGLUniformLocation | null> = {};
    private renderer: 'none' | 'webgl' | 'overlay' = 'none';
    private glFails = 0;
    private origVideoStyle: string | null = null;
    private origCanvasStyle: string | null = null;
    private origDocBackground: string | null = null;
    private bars = { contentAspect: 0, stamp: 0 };
    private tiny: HTMLCanvasElement | null = null;
    private attachTimer: number | null = null;
    private rafId = 0;
    private boundResize = () => this.layout();
    private pill: HTMLDivElement | null = null;
    /** TAK touch-controls container we raised above the CRT
     *  canvas (Build 4.1), with its original inline style. */
    private raisedTouchContainer: HTMLElement | null = null;
    private origTouchContainerStyle: string | null = null;
    private panel: HTMLDivElement | null = null;
    private panelOpen = false;

    private constructor() {}

    start() {
        if (this.started) {
            this.refresh();
            return;
        }
        this.started = true;
        window.addEventListener('resize', this.boundResize);
        this.attachTimer = window.setInterval(() => this.attach(), 1200);
        this.attach();
        this.refreshPill();
        BxLogger.info('CRT', 'started');
    }

    stop() {
        if (!this.started) {
            return;
        }
        this.started = false;
        window.removeEventListener('resize', this.boundResize);
        if (this.attachTimer !== null) {
            clearInterval(this.attachTimer);
            this.attachTimer = null;
        }
        if (this.rafId) {
            cancelAnimationFrame(this.rafId);
            this.rafId = 0;
        }
        this.restoreVideo();
        this.hidePill();
        this.video = null;
        BxLogger.info('CRT', 'stopped');
    }

    /** Re-read prefs and re-apply (settings change, preset, pill). */
    refresh() {
        if (!this.started) {
            return;
        }
        this.glFails = 0;
        this.attach();
        this.refreshPill();
        if (this.panelOpen) {
            this.renderPanel();
        }
    }

    private isActive(cfg: CrtConfig): boolean {
        return cfg.aspect !== 'off' || cfg.shader;
    }

    private findVideo(): HTMLVideoElement | null {
        const manager = STATES.currentStream.streamPlayerManager;
        const fromManager = manager?.getPlayerElement() as HTMLVideoElement | undefined;
        // getPlayerElement returns the canvas when a canvas player is
        // active; the picture source is always the <video>.
        const videos = Array.from(document.querySelectorAll('video'));
        if (fromManager && fromManager.tagName === 'VIDEO' && fromManager.videoWidth > 0) {
            return fromManager;
        }
        let best: HTMLVideoElement | null = null;
        let bestScore = 0;
        for (const v of videos) {
            const rect = v.getBoundingClientRect();
            const score = (v.videoWidth || 0) * (v.videoHeight || 0) + rect.width * rect.height;
            if (v.videoWidth > 0 && score > bestScore) {
                bestScore = score;
                best = v;
            }
        }
        return best;
    }

    private attach() {
        if (!this.started) {
            return;
        }
        const v = this.findVideo();
        if (v && v !== this.video) {
            this.restoreVideo();
            this.video = v;
            this.bars = { contentAspect: 0, stamp: 0 };
            this.layout();
            this.loop();
        } else if (v) {
            this.layout();
        } else if (!this.isActive(readConfig())) {
            this.restoreVideo();
        }
    }

    private ensureCanvas(): HTMLCanvasElement {
        if (this.canvas?.isConnected) {
            return this.canvas;
        }
        const canvas = document.createElement('canvas');
        canvas.id = 'lockhart-crt-canvas';
        canvas.style.cssText = `position:fixed;pointer-events:none;z-index:${CRT_Z.canvas};background:#000;`;
        document.body.appendChild(canvas);
        this.canvas = canvas;
        this.gl = null;
        this.prog = null;
        this.tex = null;
        this.uniforms = {};
        this.glFails = 0;
        return canvas;
    }

    private initGl(): boolean {
        if (this.gl && this.prog) {
            return true;
        }
        const canvas = this.ensureCanvas();
        try {
            const gl = (canvas.getContext('webgl', {
                alpha: false,
                antialias: false,
                depth: false,
                stencil: false,
                powerPreference: 'high-performance',
            }) || canvas.getContext('experimental-webgl')) as WebGLRenderingContext | null;
            if (!gl) {
                return false;
            }
            const compile = (type: number, src: string) => {
                const shader = gl.createShader(type)!;
                gl.shaderSource(shader, src);
                gl.compileShader(shader);
                if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
                    throw new Error(gl.getShaderInfoLog(shader) || 'shader compile failed');
                }
                return shader;
            };
            const prog = gl.createProgram()!;
            gl.attachShader(prog, compile(gl.VERTEX_SHADER, VERT));
            gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, FRAG));
            gl.linkProgram(prog);
            if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
                throw new Error(gl.getProgramInfoLog(prog) || 'program link failed');
            }
            gl.useProgram(prog);
            const buf = gl.createBuffer();
            gl.bindBuffer(gl.ARRAY_BUFFER, buf);
            gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
            const loc = gl.getAttribLocation(prog, 'aPos');
            gl.enableVertexAttribArray(loc);
            gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
            const tex = gl.createTexture();
            gl.bindTexture(gl.TEXTURE_2D, tex);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
            this.gl = gl;
            this.prog = prog;
            this.tex = tex;
            this.uniforms = {};
            return true;
        } catch (e) {
            BxLogger.warning('CRT', 'WebGL init failed, using overlay fallback', e);
            this.gl = null;
            this.prog = null;
            return false;
        }
    }

    private ensureOverlay(): HTMLDivElement {
        if (this.overlay?.isConnected) {
            return this.overlay;
        }
        const overlay = document.createElement('div');
        overlay.id = 'lockhart-crt-overlay';
        overlay.style.cssText = `position:fixed;pointer-events:none;z-index:${CRT_Z.overlay};`
            + 'background:'
            + 'repeating-linear-gradient(0deg, rgba(0,0,0,0.28) 0px, rgba(0,0,0,0.28) 1px, transparent 1px, transparent 3px),'
            + 'repeating-linear-gradient(90deg, rgba(255,0,0,0.06) 0px, rgba(0,255,0,0.06) 1px, rgba(0,0,255,0.06) 2px, transparent 3px),'
            + 'radial-gradient(ellipse at center, transparent 55%, rgba(0,0,0,0.35) 100%);';
        document.body.appendChild(overlay);
        this.overlay = overlay;
        return overlay;
    }

    private hideClarityCanvas() {
        const canvasPlayer = STATES.currentStream.streamPlayerManager?.getCanvasPlayer();
        const canvas = canvasPlayer?.getCanvas() as HTMLCanvasElement | undefined;
        if (canvas && this.origCanvasStyle === null) {
            this.origCanvasStyle = canvas.style.cssText;
            canvas.style.visibility = 'hidden';
        }
    }

    private restoreVideo() {
        if (this.video && this.origVideoStyle !== null) {
            this.video.style.cssText = this.origVideoStyle;
            this.origVideoStyle = null;
        }
        const canvasPlayer = STATES.currentStream.streamPlayerManager?.getCanvasPlayer();
        const canvas = canvasPlayer?.getCanvas() as HTMLCanvasElement | undefined;
        if (canvas && this.origCanvasStyle !== null) {
            canvas.style.cssText = this.origCanvasStyle;
            this.origCanvasStyle = null;
        }
        if (this.origDocBackground !== null) {
            document.documentElement.style.background = this.origDocBackground;
            this.origDocBackground = null;
        }
        if (this.canvas) {
            this.canvas.style.display = 'none';
        }
        if (this.overlay) {
            this.overlay.style.display = 'none';
        }
        this.restoreTouchControls();
        this.renderer = 'none';
    }

    /**
     * Raise Microsoft's touch-controls (TAK) container above the
     * CRT canvas (Build 4.1). Device proof 2026-12-13: controls
     * rendered UNDER the CRT picture, stick/X half-hidden behind
     * the box edges. The container is the parent of
     * #BabylonCanvasContainer-main — the same node
     * TouchController toggles for visibility, so identification
     * is proven in existing code. Only z-index (and position if
     * static) change; touch input, GameBar and stats are
     * untouched. Original inline style restored on stop.
     * Called from layout(), so a recreated container is re-raised.
     */
    private raiseTouchControls() {
        const container = document.querySelector('#BabylonCanvasContainer-main')?.parentElement as HTMLElement | null;
        if (!container) {
            return;
        }
        if (this.raisedTouchContainer !== container) {
            this.restoreTouchControls();
            this.raisedTouchContainer = container;
            this.origTouchContainerStyle = container.style.cssText;
            BxLogger.info('CRT', 'touch controls container raised above CRT canvas (z-index ' + CRT_Z.touchControls + ')');
        }
        if (getComputedStyle(container).position === 'static') {
            container.style.position = 'relative';
        }
        container.style.zIndex = String(CRT_Z.touchControls);
    }

    private restoreTouchControls() {
        if (this.raisedTouchContainer && this.origTouchContainerStyle !== null) {
            this.raisedTouchContainer.style.cssText = this.origTouchContainerStyle;
        }
        this.raisedTouchContainer = null;
        this.origTouchContainerStyle = null;
    }

    private layout() {
        if (!this.started || !this.video) {
            return;
        }
        const cfg = readConfig();
        if (!this.isActive(cfg)) {
            this.restoreVideo();
            return;
        }
        const box = crtBoxRect(window.innerWidth, window.innerHeight, cfg.aspect);
        if (this.origDocBackground === null) {
            this.origDocBackground = document.documentElement.style.background;
            document.documentElement.style.background = '#000';
        }
        if (this.origVideoStyle === null) {
            this.origVideoStyle = this.video.style.cssText;
        }
        this.hideClarityCanvas();
        this.raiseTouchControls();

        if (this.glFails < 3 && this.initGl()) {
            this.renderer = 'webgl';
            if (this.overlay) {
                this.overlay.style.display = 'none';
            }
            const canvas = this.ensureCanvas();
            canvas.style.display = 'block';
            canvas.style.left = `${box.left}px`;
            canvas.style.top = `${box.top}px`;
            canvas.style.width = `${box.width}px`;
            canvas.style.height = `${box.height}px`;
            const size = crtCanvasSize(box, cfg.aspect, window.devicePixelRatio || 1);
            if (canvas.width !== size.width || canvas.height !== size.height) {
                canvas.width = size.width;
                canvas.height = size.height;
            }
            // Keep the original decoding and audible, just invisible.
            this.video.style.opacity = '0.001';
            return;
        }

        // Fallback: squeeze the element itself into the box, with the
        // mask overlay when the shader is on.
        this.renderer = 'overlay';
        if (this.canvas) {
            this.canvas.style.display = 'none';
        }
        const overlay = this.ensureOverlay();
        overlay.style.display = cfg.shader ? 'block' : 'none';
        overlay.style.left = `${box.left}px`;
        overlay.style.top = `${box.top}px`;
        overlay.style.width = `${box.width}px`;
        overlay.style.height = `${box.height}px`;
        const video = this.video;
        video.style.position = 'fixed';
        video.style.left = `${box.left}px`;
        video.style.top = `${box.top}px`;
        video.style.width = `${box.width}px`;
        video.style.height = `${box.height}px`;
        video.style.objectFit = 'fill';
        video.style.opacity = '1';
        video.style.zIndex = String(CRT_Z.video);
    }

    private detectBars() {
        const now = performance.now();
        if (now - this.bars.stamp < 900 || !this.video || this.video.readyState < 2) {
            return;
        }
        this.bars.stamp = now;
        try {
            if (!this.tiny) {
                this.tiny = document.createElement('canvas');
                this.tiny.width = 96;
                this.tiny.height = 54;
            }
            const ctx = this.tiny.getContext('2d', { willReadFrequently: true })!;
            ctx.drawImage(this.video, 0, 0, 96, 54);
            const data = ctx.getImageData(0, 0, 96, 54).data;
            const dark: boolean[] = [];
            for (let x = 0; x < 96; x++) {
                let sum = 0;
                let count = 0;
                for (let y = 4; y < 50; y += 3) {
                    const i = (y * 96 + x) * 4;
                    sum += data[i] + data[i + 1] + data[i + 2];
                    count++;
                }
                dark.push(sum / count < 36);
            }
            const srcAspect = this.video.videoWidth / this.video.videoHeight;
            this.bars.contentAspect = crtContentAspectFromBars(dark, srcAspect);
        } catch {
            this.bars.contentAspect = 0;
        }
    }

    private uniform(name: string): WebGLUniformLocation | null {
        if (!(name in this.uniforms)) {
            this.uniforms[name] = this.gl!.getUniformLocation(this.prog!, name);
        }
        return this.uniforms[name];
    }

    private render() {
        if (!this.started || !this.video) {
            return;
        }
        const cfg = readConfig();
        if (!this.isActive(cfg) || this.renderer !== 'webgl' || !this.gl || !this.canvas) {
            return;
        }
        if (this.video.readyState < 2 || !this.video.videoWidth) {
            return;
        }
        this.detectBars();
        const gl = this.gl;
        try {
            gl.viewport(0, 0, this.canvas.width, this.canvas.height);
            gl.bindTexture(gl.TEXTURE_2D, this.tex);
            gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, this.video);
            const preset = getCrtPreset(cfg.presetId);
            const target = crtTargetAspect(cfg.aspect) || (this.video.videoWidth / this.video.videoHeight);
            gl.uniform2f(this.uniform('uVirtSize'), Math.round(preset.virtLines * target), preset.virtLines);
            const srcAspect = this.video.videoWidth / this.video.videoHeight;
            const map = crtMapX(srcAspect, cfg.aspect, cfg.blend, this.bars.contentAspect);
            gl.uniform2f(this.uniform('uMapX'), map[0], map[1]);
            gl.uniform1f(this.uniform('uTime'), performance.now() / 1000);
            gl.uniform1f(this.uniform('uEnabled'), cfg.shader ? 1 : 0);
            gl.uniform1f(this.uniform('uPanorama'), cfg.panorama ? 1 : 0);
            gl.uniform1f(this.uniform('uMaskType'), preset.maskType);
            gl.uniform1f(this.uniform('uMask'), cfg.mask * 0.85);
            gl.uniform1f(this.uniform('uCurvature'), cfg.curvature);
            gl.uniform1f(this.uniform('uScanlines'), cfg.scanlines);
            gl.uniform1f(this.uniform('uBloom'), cfg.bloom);
            gl.uniform1f(this.uniform('uGamma'), 1 / (2.2 * cfg.gamma));
            gl.uniform1f(this.uniform('uTemperature'), cfg.temperature);
            gl.uniform1f(this.uniform('uOverscan'), cfg.overscan);
            gl.uniform1f(this.uniform('uSoftness'), preset.softness);
            gl.uniform1f(this.uniform('uVignette'), preset.vignette);
            gl.drawArrays(gl.TRIANGLES, 0, 3);
            this.glFails = 0;
        } catch (e) {
            this.glFails++;
            if (this.glFails >= 3) {
                BxLogger.warning('CRT', 'WebGL frame copy failed repeatedly, overlay fallback', e);
                this.layout();
            }
        }
    }

    private loop() {
        if (!this.started) {
            return;
        }
        this.render();
        const video = this.video as (HTMLVideoElement & {
            requestVideoFrameCallback?: (cb: () => void) => number;
        }) | null;
        if (video?.requestVideoFrameCallback) {
            video.requestVideoFrameCallback(() => this.loop());
        } else {
            this.rafId = requestAnimationFrame(() => this.loop());
        }
    }

    /* ---- Shortcut pill + quick panel ------------------------------- */

    private pillState(): PillState {
        return clampPill({
            x: getStreamPref(StreamPref.CRT_PILL_X) / 1000,
            y: getStreamPref(StreamPref.CRT_PILL_Y) / 1000,
            size: getStreamPref(StreamPref.CRT_PILL_SIZE),
            opacity: getStreamPref(StreamPref.CRT_PILL_OPACITY),
        }, window.innerWidth, window.innerHeight);
    }

    private ensurePill(): HTMLDivElement {
        if (this.pill?.isConnected) {
            return this.pill;
        }
        const pill = document.createElement('div');
        pill.id = 'lockhart-crt-pill';
        pill.textContent = 'CRT';
        pill.style.cssText = `position:fixed;z-index:${CRT_Z.pill};touch-action:none;`
            + 'display:flex;align-items:center;justify-content:center;'
            + 'background:rgba(16,20,24,.72);color:#fff;font:700 13px sans-serif;'
            + 'border:2px solid rgba(255,255,255,.55);border-radius:999px;'
            + 'user-select:none;-webkit-user-select:none;cursor:pointer;';
        const grip = document.createElement('div');
        grip.id = 'lockhart-crt-pill-grip';
        grip.style.cssText = 'position:absolute;right:-6px;bottom:-6px;width:18px;height:18px;'
            + 'border-radius:50%;background:rgba(255,255,255,.35);'
            + 'border:2px solid rgba(255,255,255,.7);touch-action:none;cursor:nwse-resize;';
        pill.appendChild(grip);
        document.body.appendChild(pill);
        this.pill = pill;
        this.bindPillDrag(pill, grip);
        return pill;
    }

    private bindPillDrag(pill: HTMLDivElement, grip: HTMLDivElement) {
        pill.addEventListener('pointerdown', (e: PointerEvent) => {
            if (e.target === grip) {
                return;
            }
            e.preventDefault();
            try { pill.setPointerCapture(e.pointerId); } catch { /* noop */ }
            const startX = e.clientX;
            const startY = e.clientY;
            const start = this.pillState();
            const downAt = performance.now();
            let last = start;
            const move = (ev: PointerEvent) => {
                last = clampPill({
                    ...start,
                    x: start.x + (ev.clientX - startX) / window.innerWidth,
                    y: start.y + (ev.clientY - startY) / window.innerHeight,
                }, window.innerWidth, window.innerHeight);
                this.positionPill(last);
            };
            const up = (ev: PointerEvent) => {
                pill.removeEventListener('pointermove', move);
                pill.removeEventListener('pointerup', up);
                pill.removeEventListener('pointercancel', up);
                if (isPillTap(ev.clientX - startX, ev.clientY - startY, performance.now() - downAt)) {
                    this.togglePanel();
                } else {
                    setStreamPref(StreamPref.CRT_PILL_X, Math.round(last.x * 1000), 'direct');
                    setStreamPref(StreamPref.CRT_PILL_Y, Math.round(last.y * 1000), 'direct');
                    if (this.panelOpen) {
                        this.renderPanel();
                    }
                }
            };
            pill.addEventListener('pointermove', move);
            pill.addEventListener('pointerup', up);
            pill.addEventListener('pointercancel', up);
        });

        grip.addEventListener('pointerdown', (e: PointerEvent) => {
            e.preventDefault();
            e.stopPropagation();
            try { grip.setPointerCapture(e.pointerId); } catch { /* noop */ }
            const startX = e.clientX;
            const startSize = this.pillState().size;
            const move = (ev: PointerEvent) => {
                const state = { ...this.pillState(), size: pillSizeFromGrip(startSize, ev.clientX - startX) };
                this.positionPill(clampPill(state, window.innerWidth, window.innerHeight));
            };
            const up = (ev: PointerEvent) => {
                grip.removeEventListener('pointermove', move);
                grip.removeEventListener('pointerup', up);
                grip.removeEventListener('pointercancel', up);
                setStreamPref(StreamPref.CRT_PILL_SIZE, pillSizeFromGrip(startSize, ev.clientX - startX), 'direct');
                this.refreshPill();
            };
            grip.addEventListener('pointermove', move);
            grip.addEventListener('pointerup', up);
            grip.addEventListener('pointercancel', up);
        });
    }

    private positionPill(state: PillState) {
        if (!this.pill) {
            return;
        }
        const width = PILL_BASE_WIDTH * state.size / 100;
        const height = PILL_BASE_HEIGHT * state.size / 100;
        this.pill.style.width = `${width}px`;
        this.pill.style.height = `${height}px`;
        this.pill.style.left = `${state.x * window.innerWidth - width / 2}px`;
        this.pill.style.top = `${state.y * window.innerHeight - height / 2}px`;
        this.pill.style.opacity = `${state.opacity / 100}`;
        this.pill.style.fontSize = `${Math.round(13 * state.size / 100)}px`;
    }

    private refreshPill() {
        if (!this.started || !getStreamPref(StreamPref.CRT_PILL_ENABLED)) {
            this.hidePill();
            return;
        }
        const pill = this.ensurePill();
        pill.style.display = 'flex';
        this.positionPill(this.pillState());
    }

    private hidePill() {
        if (this.pill) {
            this.pill.style.display = 'none';
        }
        this.panelOpen = false;
        if (this.panel) {
            this.panel.style.display = 'none';
        }
    }

    private togglePanel() {
        this.panelOpen = !this.panelOpen;
        if (this.panelOpen) {
            this.renderPanel();
        } else if (this.panel) {
            this.panel.style.display = 'none';
        }
    }

    private renderPanel() {
        if (!this.panel?.isConnected) {
            const panel = document.createElement('div');
            panel.id = 'lockhart-crt-panel';
            panel.style.cssText = `position:fixed;z-index:${CRT_Z.panel};min-width:230px;`
                + 'background:rgba(14,18,22,.94);color:#fff;font:14px sans-serif;'
                + 'border:1px solid rgba(255,255,255,.35);border-radius:12px;'
                + 'padding:10px;user-select:none;-webkit-user-select:none;';
            document.body.appendChild(panel);
            this.panel = panel;
        }
        const panel = this.panel;
        const cfg = readConfig();
        panel.innerHTML = '';

        const title = document.createElement('div');
        title.textContent = t('crt-tube');
        title.style.cssText = 'font-weight:700;margin-bottom:8px;';
        panel.appendChild(title);

        const row = (label: string, buttons: Array<{ text: string; active: boolean; onClick: () => void }>) => {
            const wrap = document.createElement('div');
            wrap.style.cssText = 'display:flex;align-items:center;gap:6px;margin:6px 0;flex-wrap:wrap;';
            const caption = document.createElement('span');
            caption.textContent = label;
            caption.style.cssText = 'min-width:64px;opacity:.8;';
            wrap.appendChild(caption);
            for (const b of buttons) {
                const btn = document.createElement('button');
                btn.textContent = b.text;
                btn.style.cssText = 'padding:6px 10px;border-radius:999px;border:1px solid rgba(255,255,255,.5);'
                    + (b.active ? 'background:#107c10;color:#fff;' : 'background:transparent;color:#fff;');
                btn.addEventListener('click', () => {
                    b.onClick();
                    this.refresh();
                });
                wrap.appendChild(btn);
            }
            panel.appendChild(wrap);
        };

        row(t('crt-aspect'), (['off', '4:3', '16:10'] as CrtAspect[]).map(aspect => ({
            text: aspect === 'off' ? t('off') : aspect,
            active: cfg.aspect === aspect,
            onClick: () => setStreamPref(StreamPref.CRT_ASPECT, aspect, 'ui'),
        })));
        row(t('crt-preset'), [
            { text: 'Trinitron', active: cfg.presetId === 'trinitron', onClick: () => setStreamPref(StreamPref.CRT_PRESET, 'trinitron', 'ui') },
            { text: 'Shadow', active: cfg.presetId === 'shadow-mask', onClick: () => setStreamPref(StreamPref.CRT_PRESET, 'shadow-mask', 'ui') },
            { text: 'Monitor', active: cfg.presetId === 'pc-monitor', onClick: () => setStreamPref(StreamPref.CRT_PRESET, 'pc-monitor', 'ui') },
        ]);
        row(t('crt-shader'), [
            { text: t('on'), active: cfg.shader, onClick: () => setStreamPref(StreamPref.CRT_SHADER, true, 'ui') },
            { text: t('off'), active: !cfg.shader, onClick: () => setStreamPref(StreamPref.CRT_SHADER, false, 'ui') },
        ]);

        const close = document.createElement('button');
        close.textContent = t('close');
        close.style.cssText = 'margin-top:8px;padding:6px 12px;border-radius:999px;'
            + 'border:1px solid rgba(255,255,255,.5);background:transparent;color:#fff;';
        close.addEventListener('click', () => this.togglePanel());
        panel.appendChild(close);

        // Anchor near the pill, clamped on screen.
        const state = this.pillState();
        panel.style.display = 'block';
        const panelW = panel.offsetWidth || 250;
        const panelH = panel.offsetHeight || 190;
        const left = Math.max(8, Math.min(window.innerWidth - panelW - 8, state.x * window.innerWidth - panelW / 2));
        let top = state.y * window.innerHeight + 28;
        if (top + panelH > window.innerHeight - 8) {
            top = Math.max(8, state.y * window.innerHeight - panelH - 28);
        }
        panel.style.left = `${left}px`;
        panel.style.top = `${top}px`;
    }
}
