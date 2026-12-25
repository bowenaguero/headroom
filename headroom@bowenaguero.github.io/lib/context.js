// SPDX-License-Identifier: MIT
//
// How much each open Claude Code session carries with it, and how long its
// prompt cache lasts, from the end of the session's log. Pure functions only,
// so they can be tested with plain gjs; lib/activityStore.js reads the files.
//
// Both are estimates: the log has token counts, but not the size of the
// context window or the moment the cache expires.

import {formatTokens, parseLine} from './localUsage.js';

const HOUR = 3600;
const FIVE_MINUTES = 300;

/**
 * Finds the last reply in the end of a session log and works out what the
 * session carries. Subagents have their own context, so theirs are skipped.
 *
 * @param {string} text the end of a log; the first line may be cut off
 * @returns {{tokens: number, expiresAt: number|null, ttl: number}|null}
 *   `expiresAt` in seconds, null if nothing was cached; null when there is no
 *   reply to go by, or the conversation was compacted after it
 */
export function readContext(text) {
    const lines = text.split('\n');
    let last = null;
    for (let i = lines.length - 1; i >= 0; i--) {
        const line = lines[i];
        if (line.includes('"compact_boundary"') && isBoundary(line))
            break;
        const event = parseLine(line);
        if (!event || event.sidechain)
            continue;
        last ??= {tokens: event.input + event.cacheRead + event.cacheWrite5m + event.cacheWrite1h, at: event.t / 1000, cached: event.cacheRead > 0};
        // Reading the cache keeps it for as long again, but only a reply that
        // wrote to it says how long that is.
        const ttl = event.cacheWrite1h > 0 ? HOUR : event.cacheWrite5m > 0 ? FIVE_MINUTES : 0;
        if (ttl)
            return {tokens: last.tokens, expiresAt: last.at + ttl, ttl};
        if (!last.cached)
            break;
    }
    return last && {tokens: last.tokens, expiresAt: null, ttl: 0};
}

function isBoundary(line) {
    try {
        const json = JSON.parse(line);
        return json.type === 'system' && json.subtype === 'compact_boundary';
    } catch {
        return false;
    }
}

/**
 * The line under a session in the menu. The cache only runs down while Claude
 * is not working, so it is left out until then.
 *
 * @param {object|null} context from readContext
 * @param {string} kind from describe in activity.js
 * @param {number} now time in seconds
 * @returns {{text: string, cache: string, warn: boolean}} `cache` is '' when
 *   there is nothing to say about it; `warn` when it is about to expire
 */
export function contextNote(context, kind, now) {
    if (!context)
        return {text: '', cache: '', warn: false};
    const text = `${formatTokens(context.tokens)} context`;
    if (kind === 'working' || context.expiresAt === null)
        return {text, cache: '', warn: false};
    const left = context.expiresAt - now;
    if (left <= 0)
        return {text, cache: 'cache expired', warn: false};
    const time = left < 60 ? 'under 1m' : `${Math.floor(left / 60)}m`;
    // The last five minutes of an hour, or the last one of five.
    const warn = left <= Math.max(60, context.ttl / 12);
    return {text, cache: warn ? `cache expires in ${time}` : `cache lasts ${time}`, warn};
}
