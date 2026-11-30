/**
 * Per-game touch-layout overrides (Build 3).
 *
 * Layout resolution for a title is, in order:
 *   1. this override (saved by the layout editor, Done commits)
 *   2. the title's own custom layout (fetched from the fork's
 *      GitHub Pages, if one exists)
 *   3. the Lockhart built-in full-pad layout
 *   4. the system default (only when the user picks it)
 *
 * An override stores the edited layout `content` itself (zones
 * with the editor's moves, scales, and opacities applied), plus
 * a marker when the user explicitly chose the system default
 * for this title. Stored in localStorage under one key, as a
 * titleId -> record map — the same storage the settings system
 * uses. All access is guarded: a corrupt or foreign record is
 * ignored, never thrown.
 */

import { deepClone } from "@utils/global";

export type TouchLayoutOverride = {
    /** 'custom' = edited content below; 'system' = system default. */
    kind: 'custom' | 'system';
    /** Edited layout content (zones). Only for kind 'custom'. */
    content?: any;
    updatedAt: number;
};

const STORAGE_KEY = 'Lockhart.TouchLayoutOverrides';

function readAll(): Record<string, TouchLayoutOverride> {
    try {
        const raw = window.localStorage.getItem(STORAGE_KEY);
        if (!raw) {
            return {};
        }
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
            return {};
        }
        return parsed;
    } catch (e) {
        return {};
    }
}

function writeAll(all: Record<string, TouchLayoutOverride>) {
    try {
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify(all));
    } catch (e) {
        // Storage full or unavailable: the override is lost, but
        // the game still plays with the default layout.
    }
}

export class TouchLayoutOverrides {
    static get(titleId: string): TouchLayoutOverride | null {
        if (!titleId) {
            return null;
        }
        const record = readAll()[titleId];
        if (!record || typeof record !== 'object') {
            return null;
        }
        if (record.kind !== 'custom' && record.kind !== 'system') {
            return null;
        }
        if (record.kind === 'custom' && !record.content) {
            return null;
        }
        return deepClone(record);
    }

    static save(titleId: string, override: TouchLayoutOverride) {
        if (!titleId) {
            return;
        }
        const all = readAll();
        all[titleId] = {
            ...deepClone(override),
            updatedAt: Date.now(),
        };
        writeAll(all);
    }

    static saveCustom(titleId: string, content: any) {
        TouchLayoutOverrides.save(titleId, { kind: 'custom', content });
    }

    static saveSystem(titleId: string) {
        TouchLayoutOverrides.save(titleId, { kind: 'system' });
    }

    static delete(titleId: string) {
        if (!titleId) {
            return;
        }
        const all = readAll();
        delete all[titleId];
        writeAll(all);
    }

    static has(titleId: string): boolean {
        return TouchLayoutOverrides.get(titleId) !== null;
    }
}
