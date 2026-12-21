// SPDX-License-Identifier: MIT
// Run with: gjs -m tests/polling.test.js

import System from 'system';

import {
    AWAY_AFTER, MAX_INTERVAL, MIN_INTERVAL, errorInterval, initialState,
    isNearLimit, nextInterval, observe, observeFailure, parseRetryAfter, slowestInterval, windowsOf,
} from '../headroom@bowenaguero.github.io/lib/polling.js';

let failures = 0;
let passes = 0;

function test(name, fn) {
    try {
        fn();
        passes++;
        print(`ok - ${name}`);
    } catch (e) {
        failures++;
        print(`not ok - ${name}\n  ${e.message}`);
    }
}

function eq(actual, expected, msg = '') {
    const a = JSON.stringify(actual);
    const b = JSON.stringify(expected);
    if (a !== b)
        throw new Error(`${msg} expected ${b}, got ${a}`);
}

const NOW = new Date('2026-12-20T12:00:00Z');
const T = NOW.getTime();
const hoursFromNow = h => new Date(T + h * 3600e3);
const THRESHOLDS = [75, 90, 95];

function usage(session, weekly = 20, extra = {}) {
    return {
        session: session === null ? null : {percent: session, resetsAt: hoursFromNow(3)},
        weekly: {percent: weekly, resetsAt: hoursFromNow(72)},
        models: [],
        extra: null,
        ...extra,
    };
}

/** The state after a series of readings. */
function after(...readings) {
    return readings.reduce((s, u) => observe(s, u), initialState());
}

function plan(state, u, opts = {}) {
    return nextInterval({base: 300, state, usage: u, thresholds: THRESHOLDS, now: NOW, ...opts});
}

// --- windowsOf / observe ----------------------------------------------------

test('windowsOf lists session, weekly, models and capped extra usage', () => {
    const u = usage(10, 20, {
        models: [{key: 'opus', percent: 30, resetsAt: null}],
        extra: {used: 5, limit: 20, currency: 'USD'},
    });
    eq(windowsOf(u).map(([k, p]) => [k, p]), [['session', 10], ['weekly', 20], ['model:opus', 30], ['extra', 25]]);
});

test('windowsOf skips extra usage with no limit, and handles no reading', () => {
    eq(windowsOf(usage(10, 20, {extra: {used: 5, limit: null}})).length, 2);
    eq(windowsOf(null), []);
});

test('the first reading is neither changed nor unchanged', () => {
    const s = after(usage(10));
    eq([s.unchanged, s.changed], [0, false]);
});

test('identical readings count up, a change resets the count', () => {
    let s = after(usage(10), usage(10), usage(10));
    eq([s.unchanged, s.changed], [2, false]);
    s = observe(s, usage(11));
    eq([s.unchanged, s.changed], [0, true]);
});

test('a window appearing or disappearing counts as a change', () => {
    const s = after(usage(10), usage(null));
    eq(s.changed, true);
});

test('a success clears the failure count, a failure keeps the last reading', () => {
    let s = observeFailure(observeFailure(after(usage(10))));
    eq(s.failures, 2);
    eq(s.percents.session, 10);
    s = observe(s, usage(10));
    eq([s.failures, s.unchanged], [0, 1]);
});

// --- isNearLimit --------------------------------------------------------------

test('near means within 5 points below a threshold or the limit', () => {
    eq(isNearLimit(usage(70), THRESHOLDS), true);
    eq(isNearLimit(usage(74.9), THRESHOLDS), true);
    eq(isNearLimit(usage(69.9), THRESHOLDS), false);
    eq(isNearLimit(usage(80), THRESHOLDS), false);
    eq(isNearLimit(usage(96), THRESHOLDS), true);
    eq(isNearLimit(usage(10, 88), THRESHOLDS), true);
});

test('a window already at the limit is not near', () => {
    eq(isNearLimit(usage(100), THRESHOLDS), false);
});

test('the limit itself counts even with no thresholds', () => {
    eq(isNearLimit(usage(97), []), true);
    eq(isNearLimit(usage(72), []), false);
});

// --- nextInterval -------------------------------------------------------------

test('with adaptive refresh off the base interval is used as is', () => {
    const s = after(usage(10), usage(20));
    eq(plan(s, usage(90), {adaptive: false}), {seconds: 300, reason: 'steady'});
});

test('a first or steady reading uses the base interval', () => {
    eq(plan(after(usage(10)), usage(10)), {seconds: 300, reason: 'steady'});
    eq(plan(after(usage(10), usage(10)), usage(10)), {seconds: 300, reason: 'steady'});
});

test('climbing usage checks twice as often', () => {
    eq(plan(after(usage(10), usage(12)), usage(12)), {seconds: 150, reason: 'active'});
});

test('near a threshold checks four times as often', () => {
    eq(plan(after(usage(70)), usage(70)), {seconds: 75, reason: 'near'});
});

test('the fast pace never goes below a minute', () => {
    eq(plan(after(usage(70)), usage(70), {base: 60}).seconds, MIN_INTERVAL);
    eq(plan(after(usage(10), usage(12)), usage(12), {base: 90}).seconds, MIN_INTERVAL);
});

test('unchanged readings slow down to 2x, then 4x', () => {
    const u = usage(10);
    eq(plan(after(u, u, u, u), u), {seconds: 600, reason: 'quiet'});
    eq(plan(after(u, u, u, u, u, u, u), u), {seconds: 1200, reason: 'quiet'});
});

test('the slow pace is capped at an hour and never below the base', () => {
    const u = usage(10);
    const s = after(u, u, u, u, u, u, u);
    eq(plan(s, u, {base: 1800}).seconds, MAX_INTERVAL);
    eq(plan(s, u, {base: 3600}).seconds, 3600);
    eq(slowestInterval(300), 1200);
    eq(slowestInterval(3600), 3600);
});

test('an away user is checked on less often', () => {
    const u = usage(10);
    eq(plan(after(u), u, {idleSeconds: AWAY_AFTER}), {seconds: 1200, reason: 'away'});
    eq(plan(after(u), u, {idleSeconds: AWAY_AFTER - 1}).reason, 'steady');
});

test('away beats near when nothing is moving', () => {
    eq(plan(after(usage(72), usage(72)), usage(72), {idleSeconds: 3600}).reason, 'away');
});

test('usage that moves while away still counts as activity', () => {
    eq(plan(after(usage(10), usage(15)), usage(15), {idleSeconds: 3600}).reason, 'active');
    eq(plan(after(usage(70), usage(72)), usage(72), {idleSeconds: 3600}).reason, 'near');
});

test('a reset before the next check pulls the check in to just after it', () => {
    const u = usage(40);
    u.session.resetsAt = new Date(T + 200e3);
    eq(plan(after(u, u, u, u), u), {seconds: 230, reason: 'reset'});
});

test('the reset check is never sooner than a minute', () => {
    const u = usage(40);
    u.session.resetsAt = new Date(T + 5e3);
    eq(plan(after(u, u, u, u), u).seconds, MIN_INTERVAL);
});

test('empty windows and past resets do not pull the check in', () => {
    const u = usage(0);
    u.session.resetsAt = new Date(T + 100e3);
    eq(plan(after(u), u).reason, 'steady');
    const v = usage(40);
    v.session.resetsAt = new Date(T - 100e3);
    eq(plan(after(v), v).reason, 'steady');
});

test('an out-of-range base is clamped', () => {
    eq(plan(after(usage(10)), usage(10), {base: 5}).seconds, MIN_INTERVAL);
    eq(plan(after(usage(10)), usage(10), {base: 99999}).seconds, MAX_INTERVAL);
});

// --- errorInterval ------------------------------------------------------------

test('network errors retry after a minute and double from there', () => {
    eq([1, 2, 3, 4].map(n => errorInterval({base: 300, failures: n})), [60, 120, 240, 480]);
});

test('network backoff stops at 15 minutes, or the base if longer', () => {
    eq(errorInterval({base: 300, failures: 10}), 900);
    eq(errorInterval({base: 1800, failures: 10}), 1800);
});

test('credential errors wait for the base interval', () => {
    eq(errorInterval({base: 300, failures: 3, auth: true}), 300);
});

test('rate limits honor Retry-After, within bounds', () => {
    eq(errorInterval({base: 300, failures: 1, rateLimited: true, retryAfter: 120}), 120);
    eq(errorInterval({base: 300, failures: 1, rateLimited: true, retryAfter: 1}), MIN_INTERVAL);
    eq(errorInterval({base: 300, failures: 1, rateLimited: true, retryAfter: 86400}), MAX_INTERVAL);
});

test('rate limits without Retry-After back off from five minutes', () => {
    eq([1, 2, 3, 4, 5].map(n => errorInterval({base: 120, failures: n, rateLimited: true})),
        [300, 600, 1200, 2400, 3600]);
    eq(errorInterval({base: 900, failures: 1, rateLimited: true}), 900);
});

// --- parseRetryAfter ----------------------------------------------------------

test('Retry-After in seconds', () => {
    eq(parseRetryAfter('120', NOW), 120);
    eq(parseRetryAfter(' 0 ', NOW), 0);
});

test('Retry-After as an HTTP date', () => {
    eq(parseRetryAfter('Sun, 20 Dec 2026 12:02:00 GMT', NOW), 120);
    eq(parseRetryAfter('Sun, 20 Dec 2026 11:00:00 GMT', NOW), 0);
});

test('missing or unreadable Retry-After', () => {
    eq(parseRetryAfter(null, NOW), null);
    eq(parseRetryAfter('soon', NOW), null);
});

print(`\n${passes} passed, ${failures} failed`);
if (failures)
    System.exit(1);
