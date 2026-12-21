// SPDX-License-Identifier: MIT
//
// Decides how long to wait before the next usage check. Pure functions with
// no GNOME imports, so they can be unit tested with plain gjs.
//
// The user's refresh interval is the base pace. With adaptive refresh on,
// Headroom checks more often when a limit is close or usage is climbing, and
// less often when nothing has changed for a while or the user is away.

/** Never check more often than this, whatever the pace. */
export const MIN_INTERVAL = 60;
/** Never wait longer than this between successful checks. */
export const MAX_INTERVAL = 3600;
/** How many times faster or slower than the base pace adaptive refresh goes. */
export const SPEEDUP = 4;
export const SLOWDOWN = 4;
/** A window this many points below an alert threshold (or 100%) is near it. */
export const NEAR_MARGIN = 5;
/** Unchanged readings in a row before slowing down, then slowing down more. */
export const QUIET_READINGS = 3;
export const VERY_QUIET_READINGS = 6;
/** Seconds without keyboard or mouse input before the user counts as away. */
export const AWAY_AFTER = 10 * 60;
/** Check this long after a window resets, so the new window has started. */
export const RESET_GRACE = 30;
/** Network errors back off from this, doubling each time. */
export const ERROR_BASE = 60;
/** Network errors back off to at most this (or the base pace, if longer). */
export const ERROR_MAX = 15 * 60;
/** Rate limits back off from this (or the base pace, if longer), doubling. */
export const RATE_LIMIT_BASE = 5 * 60;

function clamp(value, lo, hi) {
    return Math.min(hi, Math.max(lo, value));
}

/**
 * The tracked windows of a usage reading, as [key, percent, resetsAt].
 *
 * @param {object|null} usage a normalized usage reading
 * @returns {Array<[string, number, Date|null]>}
 */
export function windowsOf(usage) {
    if (!usage)
        return [];
    const out = [];
    if (usage.session)
        out.push(['session', usage.session.percent, usage.session.resetsAt ?? null]);
    if (usage.weekly)
        out.push(['weekly', usage.weekly.percent, usage.weekly.resetsAt ?? null]);
    for (const m of usage.models ?? [])
        out.push([`model:${m.key}`, m.percent, m.resetsAt ?? null]);
    if (usage.extra?.limit)
        out.push(['extra', (usage.extra.used / usage.extra.limit) * 100, null]);
    return out.filter(([, p]) => Number.isFinite(p));
}

/**
 * A fresh polling state: no readings yet, no failures.
 *
 * @returns {{percents: object|null, unchanged: number, failures: number}}
 */
export function initialState() {
    return {percents: null, unchanged: 0, failures: 0};
}

/**
 * Folds a successful reading into the state.
 *
 * `unchanged` counts the readings in a row that matched the one before; it
 * is 0 right after usage moved, and also after the very first reading.
 *
 * @param {object} state from initialState() or a previous call
 * @param {object} usage a normalized usage reading
 * @returns {object} the new state
 */
export function observe(state, usage) {
    const percents = Object.fromEntries(windowsOf(usage).map(([k, p]) => [k, Math.round(p * 10) / 10]));
    let unchanged = 0;
    if (state.percents) {
        const keys = new Set([...Object.keys(state.percents), ...Object.keys(percents)]);
        const same = [...keys].every(k => state.percents[k] === percents[k]);
        unchanged = same ? state.unchanged + 1 : 0;
    }
    return {percents, unchanged, failures: 0, changed: Boolean(state.percents) && unchanged === 0};
}

/**
 * Folds a failed check into the state.
 *
 * @param {object} state the current state
 * @returns {object} the new state
 */
export function observeFailure(state) {
    return {...state, failures: state.failures + 1};
}

/**
 * Whether any window is within NEAR_MARGIN points below an alert threshold
 * or the limit itself. A window already at 100% is not near: nothing changes
 * for it until it resets.
 *
 * @param {object|null} usage a normalized usage reading
 * @param {number[]} thresholds alert thresholds, in percent
 * @returns {boolean}
 */
export function isNearLimit(usage, thresholds = []) {
    const marks = [...thresholds.filter(t => Number.isFinite(t) && t > 0 && t < 100), 100];
    return windowsOf(usage).some(([, p]) => p < 100 && marks.some(t => p >= t - NEAR_MARGIN && p < t));
}

/**
 * The slowest pace adaptive refresh will choose for a base interval. Useful
 * for telling a gap in the readings from a deliberately slow pace.
 *
 * @param {number} base the user's refresh interval, in seconds
 * @returns {number} seconds
 */
export function slowestInterval(base) {
    return clamp(base * SLOWDOWN, base, MAX_INTERVAL);
}

/**
 * How long to wait before the next check after a successful reading.
 *
 * @param {object} opts
 * @param {number} opts.base the user's refresh interval, in seconds
 * @param {boolean} [opts.adaptive] whether to adapt the pace (default true)
 * @param {object} opts.state the polling state after observe()
 * @param {object|null} opts.usage the latest usage reading
 * @param {number[]} [opts.thresholds] alert thresholds, in percent
 * @param {number} [opts.idleSeconds] seconds since the user last used the keyboard or mouse
 * @param {Date} [opts.now] the current time
 * @returns {{seconds: number, reason: string}} reason is one of near, active,
 *   steady, quiet, away or reset
 */
export function nextInterval({base, adaptive = true, state, usage, thresholds = [], idleSeconds = 0, now = new Date()}) {
    base = clamp(Math.round(base), MIN_INTERVAL, MAX_INTERVAL);
    if (!adaptive)
        return {seconds: base, reason: 'steady'};

    const fast = Math.max(MIN_INTERVAL, Math.round(base / SPEEDUP));
    const brisk = Math.max(MIN_INTERVAL, Math.round(base / 2));
    const slow = slowestInterval(base);
    const away = idleSeconds >= AWAY_AFTER;
    // Usage that moves while the user is away is something running on its
    // own, such as a coding agent, so it still counts as activity.
    const changed = Boolean(state.changed);

    let plan;
    if (isNearLimit(usage, thresholds) && (changed || !away))
        plan = {seconds: fast, reason: 'near'};
    else if (changed)
        plan = {seconds: brisk, reason: 'active'};
    else if (away)
        plan = {seconds: slow, reason: 'away'};
    else if (state.unchanged >= VERY_QUIET_READINGS)
        plan = {seconds: slow, reason: 'quiet'};
    else if (state.unchanged >= QUIET_READINGS)
        plan = {seconds: clamp(base * 2, base, MAX_INTERVAL), reason: 'quiet'};
    else
        plan = {seconds: base, reason: 'steady'};

    // Check soon after a window with usage in it resets, rather than showing
    // the old numbers until the next scheduled check.
    for (const [, percent, resetsAt] of windowsOf(usage)) {
        if (!resetsAt || percent <= 0)
            continue;
        const untilReset = (resetsAt.getTime() - now.getTime()) / 1000;
        if (untilReset > 0 && untilReset + RESET_GRACE < plan.seconds)
            plan = {seconds: Math.max(MIN_INTERVAL, Math.ceil(untilReset + RESET_GRACE)), reason: 'reset'};
    }
    return plan;
}

/**
 * How long to wait before retrying after a failed check.
 *
 * Credential problems wait for the base pace (the user has to act, and the
 * preferences trigger a refresh when they do). Rate limits honor
 * Retry-After when Claude sends one, and otherwise back off from at least
 * five minutes. Other failures, mostly network blips, retry after a minute
 * and back off from there.
 *
 * @param {object} opts
 * @param {number} opts.base the user's refresh interval, in seconds
 * @param {number} opts.failures failed checks in a row, including this one
 * @param {boolean} [opts.auth] the failure needs the user to sign in again
 * @param {boolean} [opts.rateLimited] Claude answered 429
 * @param {number|null} [opts.retryAfter] seconds from a Retry-After header
 * @returns {number} seconds
 */
export function errorInterval({base, failures, auth = false, rateLimited = false, retryAfter = null}) {
    base = clamp(Math.round(base), MIN_INTERVAL, MAX_INTERVAL);
    const doublings = Math.min(Math.max(0, failures - 1), 10);
    if (auth)
        return base;
    if (rateLimited) {
        if (Number.isFinite(retryAfter) && retryAfter > 0)
            return clamp(Math.ceil(retryAfter), MIN_INTERVAL, MAX_INTERVAL);
        return clamp(Math.max(base, RATE_LIMIT_BASE) * 2 ** doublings, MIN_INTERVAL, MAX_INTERVAL);
    }
    return clamp(ERROR_BASE * 2 ** doublings, MIN_INTERVAL, Math.max(base, ERROR_MAX));
}

/**
 * Parses a Retry-After header: either seconds or an HTTP date.
 *
 * @param {string|null} value the header value
 * @param {Date} [now] the current time
 * @returns {number|null} seconds to wait, or null if absent or unreadable
 */
export function parseRetryAfter(value, now = new Date()) {
    if (value === null || value === undefined)
        return null;
    const text = String(value).trim();
    if (/^\d+$/.test(text))
        return Number(text);
    const when = Date.parse(text);
    if (Number.isNaN(when))
        return null;
    return Math.max(0, Math.ceil((when - now.getTime()) / 1000));
}
