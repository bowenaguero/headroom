// SPDX-License-Identifier: MIT
// Run with: gjs -m tests/history.test.js

import System from 'system';

import {
    MAX_SAMPLES, burnRate, emptyHistory, formatRate, isNewWindow, parseHistory,
    recordSample, samplesFor, serializeHistory, sparklineSegments, thinSamples, windowRate,
} from '../headroom@bowenaguero.github.io/lib/history.js';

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

function near(actual, expected, tolerance = 1e-6) {
    if (actual === null || Math.abs(actual - expected) > tolerance)
        throw new Error(`expected ~${expected}, got ${actual}`);
}

const NOW = new Date('2026-12-20T12:00:00Z');
const T = NOW.getTime();
const min = m => new Date(T + m * 60000);
const RESET = min(150); // a 5h session, 2.5h in

/** Records readings [[minutesFromNow, percent], ...] into a fresh history. */
function build(readings, resetsAt = RESET, key = 'session', hours = 5) {
    let history = emptyHistory();
    const resets = [];
    for (const [m, p] of readings) {
        const r = recordSample(history, key, {percent: p, resetsAt}, hours, min(m));
        history = r.history;
        if (r.reset)
            resets.push(r.reset);
    }
    return {history, resets};
}

test('recordSample appends readings in order', () => {
    const {history, resets} = build([[-20, 10], [-10, 15], [0, 22]]);
    eq(history.windows.session.samples.map(s => s.p), [10, 15, 22]);
    eq(history.windows.session.resetsAt, RESET.getTime());
    eq(resets, []);
});

test('recordSample does not change the history it was given', () => {
    const before = emptyHistory();
    recordSample(before, 'session', {percent: 5, resetsAt: RESET}, 5, NOW);
    eq(before, emptyHistory());
});

test('readings closer than 30 seconds replace the last one', () => {
    const {history} = build([[-10, 10], [-0.2, 12], [0, 13]]);
    eq(history.windows.session.samples.map(s => s.p), [10, 13]);
});

test('readings older than the window are dropped', () => {
    const {history} = build([[-400, 1], [-200, 5], [0, 9]]);
    eq(history.windows.session.samples.map(s => s.p), [5, 9]);
});

test('a later reset time starts a new window and reports the old peak', () => {
    const {history} = build([[-30, 70], [-20, 91], [-10, 88]]);
    const next = min(300);
    const r = recordSample(history, 'session', {percent: 2, resetsAt: next}, 5, NOW);
    eq(r.history.windows.session.samples.map(s => s.p), [2]);
    eq(r.history.windows.session.resetsAt, next.getTime());
    eq(r.reset.peak, 91);
    eq(r.reset.last, 88);
    eq(r.reset.lastAt.toISOString(), min(-10).toISOString());
});

test('a small shift in the reset time is not a reset', () => {
    const {history} = build([[-10, 40]]);
    const r = recordSample(history, 'session', {percent: 41, resetsAt: min(152)}, 5, NOW);
    eq(r.reset, null);
    eq(r.history.windows.session.samples.length, 2);
});

test('an expired window resets even with no new reset time', () => {
    // The stored window reset 5 minutes ago and no new session has started.
    const {history} = build([[-30, 96]], min(-5));
    const r = recordSample(history, 'session', {percent: 0, resetsAt: null}, 5, NOW);
    eq(r.reset.peak, 96);
    eq(r.history.windows.session.resetsAt, null);
    // The next session's first reading is not another reset.
    const r2 = recordSample(r.history, 'session', {percent: 3, resetsAt: min(300)}, 5, min(10));
    eq(r2.reset, null);
});

test('a large drop counts as a reset when reset times are missing', () => {
    const {history} = build([[-10, 60]], null);
    eq(recordSample(history, 'session', {percent: 55, resetsAt: null}, 5, NOW).reset, null);
    eq(recordSample(history, 'session', {percent: 3, resetsAt: null}, 5, NOW).reset.peak, 60);
});

test('isNewWindow is false with nothing stored', () => {
    eq(isNewWindow(undefined, 5, null, T), false);
    eq(isNewWindow({resetsAt: null, samples: []}, 5, null, T), false);
});

test('windows are tracked separately', () => {
    let {history} = build([[-10, 50]]);
    history = recordSample(history, 'weekly', {percent: 20, resetsAt: min(3000)}, 168, NOW).history;
    eq(Object.keys(history.windows).sort(), ['session', 'weekly']);
    eq(history.windows.weekly.samples.map(s => s.p), [20]);
});

test('thinSamples keeps the newest at full detail', () => {
    const samples = Array.from({length: 1000}, (_v, i) => ({t: i, p: i}));
    const thin = thinSamples(samples, MAX_SAMPLES);
    if (thin.length > MAX_SAMPLES)
        throw new Error(`kept ${thin.length}`);
    eq(thin.at(-1), {t: 999, p: 999});
    eq(thin.slice(-100), samples.slice(-100));
    eq(thinSamples(samples.slice(0, 5), 10).length, 5);
});

test('the log stays bounded over a week of one-minute refreshes', () => {
    let history = emptyHistory();
    const resetsAt = new Date(T + 7 * 86400e3);
    for (let m = 0; m < 7 * 1440; m += 1)
        history = recordSample(history, 'weekly', {percent: m / 120, resetsAt}, 168, new Date(T + m * 60000)).history;
    const n = history.windows.weekly.samples.length;
    if (n > MAX_SAMPLES || n < MAX_SAMPLES / 2)
        throw new Error(`kept ${n} samples`);
    if (serializeHistory(history).length > 20000)
        throw new Error('history file is too large');
});

test('parseHistory round-trips and rejects junk', () => {
    const {history} = build([[-10, 10], [0, 12]]);
    eq(parseHistory(serializeHistory(history)), history);
    eq(parseHistory('not json'), emptyHistory());
    eq(parseHistory(null), emptyHistory());
    eq(parseHistory('{"version": 99, "windows": {}}'), emptyHistory());
    const messy = parseHistory(JSON.stringify({
        version: 1,
        windows: {
            session: {resetsAt: 'soon', samples: [{t: 5, p: 2}, {t: 'x', p: 1}, null, {t: 1, p: 1}]},
            weekly: 'nope',
        },
    }));
    eq(messy, {version: 1, windows: {session: {resetsAt: null, samples: [{t: 1, p: 1}, {t: 5, p: 2}]}}});
});

test('samplesFor hides expired windows', () => {
    const {history} = build([[-10, 10], [0, 12]], min(5));
    eq(samplesFor(history, 'session', 5, NOW).length, 2);
    eq(samplesFor(history, 'session', 5, min(6)), []);
    eq(samplesFor(history, 'weekly', 168, NOW), []);
    eq(samplesFor(null, 'session', 5, NOW), []);
});

test('burnRate fits the recent slope', () => {
    // 2 points every 5 minutes: 24 points per hour.
    const samples = [-25, -20, -15, -10, -5, 0].map(m => ({t: T + m * 60000, p: 40 + (m + 25) * 0.4}));
    near(burnRate(samples, NOW), 24);
    // Older readings outside the last 30 minutes are ignored.
    const withOld = [{t: T - 90 * 60000, p: 0}, ...samples];
    near(burnRate(withOld, NOW), 24);
});

test('burnRate is null when history is thin', () => {
    const s = m => ({t: T + m * 60000, p: 10 - m});
    eq(burnRate([], NOW), null);
    eq(burnRate([s(-10), s(0)], NOW), null); // too few
    eq(burnRate([s(-6), s(-3), s(0)], NOW), null); // too short a span
    eq(burnRate([s(-60), s(-50), s(-40)], NOW), null); // too old
    eq(burnRate([s(-12), s(-6), s(0)], NOW) !== null, true);
});

test('burnRate never goes negative and is zero when idle', () => {
    const flat = [-20, -10, 0].map(m => ({t: T + m * 60000, p: 30}));
    eq(burnRate(flat, NOW), 0);
    const down = [-20, -10, 0].map(m => ({t: T + m * 60000, p: 30 - m}));
    eq(burnRate(down, NOW), 0);
});

test('sparklineSegments places points on the window and breaks at gaps', () => {
    // 5h window ending at RESET, so it started 150 minutes ago.
    const samples = [-150, -120, -115, -10, 0].map(m => ({t: T + m * 60000, p: 50}));
    const segs = sparklineSegments(samples, RESET, 5, 40 * 60000, NOW);
    eq(segs.length, 2);
    eq(segs[0].map(([x]) => Math.round(x * 100)), [0, 10, 12]);
    eq(segs[1].map(([x]) => Math.round(x * 100)), [47, 50]);
    eq(segs[1][1][1], 0.5);
});

test('sparklineSegments without a reset time ends at now and clamps y', () => {
    const samples = [{t: T - 60 * 60000, p: 120}, {t: T, p: -5}];
    const segs = sparklineSegments(samples, null, 5, 3600e3, NOW);
    eq(segs, [[[0.8, 1], [1, 0]]]);
    eq(sparklineSegments([], RESET, 5, 1, NOW), []);
});

test('formatRate', () => {
    eq(formatRate(null), '');
    eq(formatRate(0), 'Idle lately');
    eq(formatRate(0.01), 'Idle lately');
    eq(formatRate(4.26), '+4.3% per hour lately');
    eq(formatRate(18.4), '+18% per hour lately');
    eq(formatRate(0.5, 'day'), '+12% per day lately');
});

test('windowRate measures a month over a day, not half an hour', () => {
    const now = new Date('2026-12-20T12:00:00Z');
    // Flat for a day, then 1 point in the last half hour.
    const samples = [];
    for (let m = 24 * 60; m >= 0; m -= 10)
        samples.push({t: now.getTime() - m * 60000, p: m > 30 ? 10 : 10 + (30 - m) / 30});
    near(windowRate(samples, 'session', now), 2, 0.01);
    if (!(windowRate(samples, 'monthly', now) < 0.1))
        throw new Error('a busy half hour should barely move the monthly rate');
    // Under six hours of readings is too little to say.
    eq(windowRate(samples.slice(-30), 'monthly', now), null);
});

print(`\n${passes} passed, ${failures} failed`);
if (failures > 0)
    System.exit(1);
