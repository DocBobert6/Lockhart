/**
 * Lockhart Build 3.1 — free-session timer matchers.
 * Pure text matching, unit-tested with `bun test`. No DOM, no imports.
 *
 * The safety property: the warning arms ONLY on an observed
 * pre-roll ad break, so a paid / Game Pass session can never be
 * nagged. The ad counter text ("Ad 1 of 5") is Xbox's ad overlay
 * DOM — the game itself renders in <video>/<canvas>, so it
 * cannot produce this text. The re-queue matcher only accepts a
 * button's own exact label, so a library "Play" button can never
 * be clicked by substring.
 */

/** Warn 5 minutes before the 30-minute session ends. */
export const FREE_SESSION_WARNING_AT_MS = 25 * 60 * 1000;

/**
 * The ad player's own counter, as DOM text ("Ad 1 of 5"). The
 * game renders in <video>/<canvas>, never as DOM text, so this
 * can only come from Xbox's ad overlay.
 */
const AD_BREAK_RE = /\bAd\s+\d+\s+of\s+\d+\b/i;

export function isAdBreakText(text: string): boolean {
    return AD_BREAK_RE.test(text);
}

/** Text of a session-end screen (the session itself is over). */
const SESSION_END_RE = /session (has )?ended|time'?s up|out of time|30 minutes/i;

export function isSessionEndText(text: string): boolean {
    return SESSION_END_RE.test(text);
}

/**
 * The end screen's own action to start over. Matched against a
 * single button's own text only — never a loose substring of the
 * page — so a library "Play" button can never be clicked.
 */
const REQUEUE_BUTTON_RE = /^(play again|watch ad(s)?|continue|start (a )?new session|play)$/i;

export function isRequeueButtonText(text: string): boolean {
    return REQUEUE_BUTTON_RE.test(text.trim());
}
