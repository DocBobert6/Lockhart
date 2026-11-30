/**
 * Lockhart built-in full-pad touch layout (Build 3).
 *
 * The default touch layout for every game that has no per-title
 * custom layout: both sticks, D-pad, ABXY, bumpers/triggers,
 * Menu/View — the full pad. Authored in Microsoft's touch-layout
 * schema, verified against the upstream layout files
 * (touch-layouts/layouts/*.json on the gh-pages branch): zones
 * are left/right/upper with inner/outer arrays, items are
 * joystick / directionalPad / button / touchpad, `scale` is the
 * per-item size multiplier (0.8–2.2 in the wild), opacity lives
 * in styles.default.faceImage/background. There are NO absolute
 * x/y/size fields anywhere in the schema — controls are placed
 * by the layout engine into clusters, so moving a control means
 * reassigning its zone and resizing it means changing `scale`.
 *
 * Restyle: face buttons, bumpers, triggers and the D-pad carry
 * the Lockhart green (#107C10) as a low-opacity background; the
 * face buttons otherwise use the engine's default glyphs (bare
 * buttons, exactly like the upstream FIFA layout does for ABXY).
 * Opacity default is 1.0 (100%) — the patcher only rewrites the
 * client's opacityMultiplier when the default-opacity pref is
 * not 100.
 *
 * Per-game overrides (see touch-layout-overrides.ts) replace
 * this content for one title; the settings layout picker can
 * still select the title's own custom layout or the system
 * default instead.
 */

const LOCKHART_GREEN = '#107C10';

function lockhartFaceButton(action: string) {
    // No faceImage override: the engine renders its default glyph
    // for the action (bare buttons, exactly like the upstream FIFA
    // layout does for ABXY). Only the Lockhart background is styled.
    return {
        type: 'button',
        action,
        styles: {
            default: {
                background: {
                    type: 'color',
                    value: LOCKHART_GREEN,
                    opacity: 0.2,
                },
            },
        },
    };
}

export const LOCKHART_FULL_PAD_LAYOUT = {
    left: {
        inner: [
            {
                type: 'joystick',
                expand: false,
                axis: {
                    input: 'axisXY',
                    output: 'leftJoystick',
                    deadzone: {
                        threshold: 0.05,
                        radial: true,
                    },
                },
            },
        ],
        outer: [
            {
                type: 'directionalPad',
                interaction: {
                    activationType: 'exclusive',
                },
                scale: 1.2,
            },
            {
                type: 'button',
                action: 'leftThumb',
            },
            lockhartFaceButton('leftBumper'),
            lockhartFaceButton('leftTrigger'),
        ],
    },
    right: {
        inner: [
            lockhartFaceButton('gamepadY'),
            lockhartFaceButton('gamepadB'),
            lockhartFaceButton('gamepadA'),
            lockhartFaceButton('gamepadX'),
        ],
        outer: [
            lockhartFaceButton('rightBumper'),
            lockhartFaceButton('rightTrigger'),
            {
                type: 'button',
                action: 'rightThumb',
            },
            [
                {
                    type: 'joystick',
                    expand: false,
                    axis: {
                        input: 'axisXY',
                        output: 'rightJoystick',
                        deadzone: {
                            threshold: 0.05,
                            radial: true,
                        },
                    },
                },
            ],
        ],
    },
    upper: {
        right: [
            {
                type: 'button',
                action: 'menu',
            },
            {
                type: 'button',
                action: 'view',
            },
        ],
    },
};

export const LOCKHART_FULL_PAD_LAYOUT_ID = 'lockhart-full-pad';

export const LOCKHART_FULL_PAD_DEFINITION = {
    name: 'Lockhart',
    default_layout: LOCKHART_FULL_PAD_LAYOUT_ID,
    layouts: {
        [LOCKHART_FULL_PAD_LAYOUT_ID]: {
            name: 'Lockhart Full Pad',
            author: 'Lockhart',
            content: LOCKHART_FULL_PAD_LAYOUT,
        },
    },
};

// Re-exported for the editor: the shared green, so the editor
// preview and the layout cannot drift apart.
export { LOCKHART_GREEN };
