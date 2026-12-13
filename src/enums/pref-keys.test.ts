/**
 * Lockhart Build 4.1 — ALL_PREFS completeness guard.
 *
 * Device verdict 2026-12-13: tapping the header button alerted
 * "Missing pref definition: haptics.enabled" and Settings never
 * opened. HAPTICS_ENABLED / HAPTICS_STRENGTH existed in the
 * GlobalPref enum, the type map and the storage definitions,
 * but were missing from ALL_PREFS.global — and getPrefInfo()
 * treats ALL_PREFS membership as the definition of existence.
 *
 * GlobalPref/StreamPref are const enums (inlined, no runtime
 * object to enumerate), so this test parses the source: every
 * enum member must be listed in ALL_PREFS, and vice versa.
 * FAILS on the pre-4.1 source, passes once both haptics prefs
 * are listed.
 */
import { describe, test, expect } from 'bun:test';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('./pref-keys.ts', import.meta.url), 'utf8');

function enumMembers(name: string): string[] {
    const block = source.match(new RegExp(`export const enum ${name} \\{([\\s\\S]*?)\\n\\}`));
    if (!block) throw new Error(`enum ${name} not found in pref-keys.ts`);
    return [...block[1].matchAll(/^\s+([A-Z_0-9]+) =/gm)].map(m => m[1]);
}

function allPrefsListed(name: string): string[] {
    const section = source.split('ALL_PREFS')[1];
    if (!section) throw new Error('ALL_PREFS not found in pref-keys.ts');
    return [...new Set([...section.matchAll(new RegExp(`${name}\\.([A-Z_0-9]+)`, 'g'))].map(m => m[1]))];
}

describe('ALL_PREFS completeness', () => {
    for (const name of ['GlobalPref', 'StreamPref']) {
        test(`every ${name} member is listed in ALL_PREFS`, () => {
            const missing = enumMembers(name).filter(m => !allPrefsListed(name).includes(m));
            expect(missing).toEqual([]);
        });

        test(`ALL_PREFS lists no unknown ${name} members`, () => {
            const extra = allPrefsListed(name).filter(m => !enumMembers(name).includes(m));
            expect(extra).toEqual([]);
        });
    }
});
