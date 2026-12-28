// SPDX-License-Identifier: MIT
// Run with: gjs -m tests/usage.test.js

import System from 'system';

import {
    crossedThresholds, dailyBudget, elapsedFraction, forecast, formatAgo, formatCountdown, formatMoney,
    formatMoneyCompact, formatPercent, formatSpendRate, monthHours, monthlyWindow, nextMonthStart, parseCredentials, parseExtraUsage,
    parseResetTime, parseSpend, parseUsage, parseUtilization, pickOrganization, primaryWindow, severity,
    shouldNotifyReset, tightestWeekly,
} from '../headroom@bowenaguero.github.io/lib/usage.js';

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

function throws(fn, pattern) {
    try {
        fn();
    } catch (e) {
        if (pattern && !pattern.test(e.message))
            throw new Error(`threw "${e.message}", expected ${pattern}`);
        return;
    }
    throw new Error('expected an exception');
}

const NOW = new Date('2026-12-20T12:00:00Z');

test('parseUtilization accepts numbers, strings and percent strings', () => {
    eq(parseUtilization(42), 42);
    eq(parseUtilization(12.5), 12.5);
    eq(parseUtilization(' 37% '), 37);
    eq(parseUtilization('abc'), null);
    eq(parseUtilization(''), null);
    eq(parseUtilization(null), null);
    eq(parseUtilization(NaN), null);
});

test('parseResetTime handles ISO strings and epoch seconds or ms', () => {
    eq(parseResetTime('2026-12-20T15:00:00.123Z').toISOString(), '2026-12-20T15:00:00.123Z');
    eq(parseResetTime(1766242800).toISOString(), '2025-12-20T15:00:00.000Z');
    eq(parseResetTime(1766242800000).toISOString(), '2025-12-20T15:00:00.000Z');
    eq(parseResetTime('not a date'), null);
    eq(parseResetTime(null), null);
});

test('parseUsage reads session, weekly and legacy model fields', () => {
    const u = parseUsage({
        five_hour: {utilization: 41, resets_at: '2026-12-20T14:00:00Z'},
        seven_day: {utilization: 12.5, resets_at: '2026-12-24T18:00:00Z'},
        seven_day_opus: {utilization: 30, resets_at: null},
        seven_day_sonnet: null,
    });
    eq(u.session.percent, 41);
    eq(u.session.resetsAt.toISOString(), '2026-12-20T14:00:00.000Z');
    eq(u.weekly.percent, 12.5);
    eq(u.models.map(m => [m.key, m.percent]), [['opus', 30]]);
    eq(u.extra, null);
});

test('parseUsage lets limits[] override legacy per-model fields', () => {
    const u = parseUsage({
        five_hour: {utilization: 5, resets_at: null},
        seven_day: {utilization: 10, resets_at: null},
        seven_day_opus: {utilization: 1},
        limits: [
            {kind: 'weekly_scoped', percent: 73, resets_at: '2026-12-25T00:00:00Z',
                scope: {model: {id: null, display_name: 'Fable'}}},
            {kind: 'weekly_scoped', percent: '44', scope: {model: {id: 'claude-opus-5-5', display_name: 'Opus'}}},
            {kind: 'weekly_scoped', percent: 9, scope: {model: {id: null, display_name: 'Unknown'}}},
            {kind: 'session', percent: 99},
        ],
    });
    eq(u.models.map(m => [m.key, m.label, m.percent]), [['fable', 'Fable', 73], ['opus', 'Opus', 44]]);
    eq(u.models[0].resetsAt.toISOString(), '2026-12-25T00:00:00.000Z');
});

test('parseUsage handles plans without a five-hour window', () => {
    const u = parseUsage({five_hour: null, seven_day: {utilization: 22}});
    eq(u.session, null);
    eq(primaryWindow(u).label, 'Weekly');
    eq(primaryWindow(u).percent, 22);
});

test('parseUsage rejects non-objects', () => {
    throws(() => parseUsage(null), /not a JSON object/);
    throws(() => parseUsage([]), /not a JSON object/);
});

test('parseExtraUsage converts cents and ignores disabled spend', () => {
    eq(parseExtraUsage({is_enabled: true, used_credits: 1234, monthly_credit_limit: 5000, currency: 'EUR'}),
        {used: 12.34, limit: 50, currency: 'EUR'});
    eq(parseExtraUsage({is_enabled: true, used_credits: 0, monthly_limit: null}),
        {used: 0, limit: null, currency: 'USD'});
    eq(parseExtraUsage({is_enabled: false, used_credits: 10}), null);
    eq(parseExtraUsage(undefined), null);
});

test('primaryWindow prefers the session', () => {
    eq(primaryWindow({session: {percent: 3, resetsAt: null}, weekly: {percent: 9, resetsAt: null}}).label, 'Session');
    eq(primaryWindow(null), null);
});

test('formatCountdown', () => {
    const at = mins => new Date(NOW.getTime() + mins * 60000);
    eq(formatCountdown(at(0), NOW), 'now');
    eq(formatCountdown(at(-5), NOW), 'now');
    eq(formatCountdown(at(14), NOW), '14m');
    eq(formatCountdown(at(120), NOW), '2h');
    eq(formatCountdown(at(134), NOW), '2h 14m');
    eq(formatCountdown(at(3 * 1440 + 240), NOW), '3d 4h');
    eq(formatCountdown(at(2 * 1440), NOW), '2d');
    eq(formatCountdown(null, NOW), '');
});

test('elapsedFraction', () => {
    const resets = new Date(NOW.getTime() + 2.5 * 3600 * 1000);
    eq(elapsedFraction(resets, 5, NOW), 0.5);
    eq(elapsedFraction(new Date(NOW.getTime() + 10 * 3600 * 1000), 5, NOW), 0);
    eq(elapsedFraction(new Date(NOW.getTime() - 1000), 5, NOW), 1);
    eq(elapsedFraction(null, 5, NOW), null);
});

test('severity buckets', () => {
    eq([0, 74.9, 75, 89, 90, 94, 95, 120].map(severity),
        ['ok', 'ok', 'warn', 'warn', 'high', 'high', 'critical', 'critical']);
});

test('crossedThresholds only reports new crossings', () => {
    eq(crossedThresholds(70, 92, [95, 75, 90]), [75, 90]);
    eq(crossedThresholds(80, 85, [75, 90]), []);
    eq(crossedThresholds(null, 76, [75]), [75]);
    eq(crossedThresholds(96, 10, [75]), []);
    eq(crossedThresholds(10, 100, [0, NaN, 100]), [100]);
});

test('formatPercent and formatMoney', () => {
    eq(formatPercent(41.6), '42%');
    eq(formatPercent(41.6, true), '58%');
    eq(formatPercent(130, true), '0%');
    eq(formatMoney(12.3, 'USD'), '$12.30');
    eq(formatMoney(5, 'JPY'), '5.00 JPY');
});

test('parseCredentials reads the Claude Code token and expiry', () => {
    const future = NOW.getTime() + 3600 * 1000;
    const c = parseCredentials(JSON.stringify({
        claudeAiOauth: {accessToken: 'tok', refreshToken: 'r', expiresAt: future, subscriptionType: 'max'},
    }), NOW);
    eq([c.accessToken, c.expired, c.plan], ['tok', false, 'max']);

    const old = parseCredentials(JSON.stringify({claudeAiOauth: {accessToken: 't', expiresAt: NOW.getTime() - 1}}), NOW);
    eq(old.expired, true);

    throws(() => parseCredentials('{', NOW), /not valid JSON/);
    throws(() => parseCredentials('{"claudeAiOauth":{}}', NOW), /no access token/);
});

test('pickOrganization', () => {
    const orgs = [
        {uuid: 'a', capabilities: ['api']},
        {uuid: 'b', capabilities: ['chat', 'claude_max']},
    ];
    eq(pickOrganization(orgs).uuid, 'b');
    eq(pickOrganization(orgs, 'a').uuid, 'a');
    eq(pickOrganization(orgs, 'missing').uuid, 'b');
    eq(pickOrganization([{uuid: 'x'}]).uuid, 'x');
    eq(pickOrganization([]), null);
});

test('forecast', () => {
    const at = h => new Date(NOW.getTime() + h * 3600e3);
    // 2.5h into a 5h window at 80%: runs out in ~37.5 min.
    const hot = forecast({percent: 80, resetsAt: at(2.5)}, 5, NOW);
    eq(hot.state, 'hot');
    eq(Math.round((hot.hitsLimitAt - NOW) / 60000), 38);
    eq(forecast({percent: 40, resetsAt: at(2.5)}, 5, NOW).state, 'steady');
    eq(forecast({percent: 10, resetsAt: at(2.5)}, 5, NOW).state, 'cool');
    eq(forecast({percent: 0, resetsAt: at(2.5)}, 5, NOW).state, 'cool');
    eq(forecast({percent: 100, resetsAt: at(2.5)}, 5, NOW).state, 'limited');
    eq(forecast({percent: 50, resetsAt: null}, 5, NOW), null);
    eq(forecast({percent: 50, resetsAt: at(-1)}, 5, NOW), null);
    eq(forecast({percent: 50, resetsAt: at(6)}, 5, NOW), null);
});

test('forecast says which rate it used', () => {
    const at = h => new Date(NOW.getTime() + h * 3600e3);
    eq(forecast({percent: 80, resetsAt: at(2.5)}, 5, NOW).basis, 'average');
    eq(forecast({percent: 80, resetsAt: at(2.5)}, 5, NOW, null).basis, 'average');
    eq(forecast({percent: 80, resetsAt: at(2.5)}, 5, NOW, NaN).basis, 'average');
});

test('forecast with a recent rate uses it instead of the average', () => {
    const at = h => new Date(NOW.getTime() + h * 3600e3);
    // Average pace would run out (80% in 2.5h), but usage has stopped.
    const idle = forecast({percent: 80, resetsAt: at(2.5)}, 5, NOW, 0);
    eq([idle.state, idle.basis], ['steady', 'recent']);
    // Average pace is fine (20% in 2.5h), but the last half hour was 40%/h.
    const burst = forecast({percent: 20, resetsAt: at(2.5)}, 5, NOW, 40);
    eq([burst.state, burst.basis], ['hot', 'recent']);
    eq(Math.round((burst.hitsLimitAt - NOW) / 60000), 120);
    // 10%/h for 2.5h from 60% ends at 85%: lasts.
    eq(forecast({percent: 60, resetsAt: at(2.5)}, 5, NOW, 10).state, 'steady');
    // A fresh window that has just started climbing.
    eq(forecast({percent: 0, resetsAt: at(4.5)}, 5, NOW, 30).state, 'hot');
    eq(forecast({percent: 0, resetsAt: at(4.5)}, 5, NOW, 0).state, 'cool');
    eq(forecast({percent: 1, resetsAt: at(4.5)}, 5, NOW, 30).state, 'hot');
    eq(forecast({percent: 100, resetsAt: at(1)}, 5, NOW, 10).state, 'limited');
    eq(forecast({percent: 50, resetsAt: null}, 5, NOW, 10), null);
});

test('shouldNotifyReset needs a high peak and recent news', () => {
    const ago = h => new Date(NOW.getTime() - h * 3600e3);
    eq(shouldNotifyReset({peak: 92, last: 92, lastAt: ago(0.1)}, 75, 5, NOW), true);
    eq(shouldNotifyReset({peak: 75, last: 70, lastAt: ago(0.1)}, 75, 5, NOW), true);
    eq(shouldNotifyReset({peak: 60, last: 60, lastAt: ago(0.1)}, 75, 5, NOW), false);
    // The last reading was from long ago (the computer was off for days).
    eq(shouldNotifyReset({peak: 99, last: 99, lastAt: ago(6)}, 75, 5, NOW), false);
    eq(shouldNotifyReset({peak: 99, last: 99, lastAt: ago(6)}, 75, 168, NOW), true);
    eq(shouldNotifyReset(null, 75, 5, NOW), false);
});

test('formatAgo', () => {
    const ago = m => new Date(NOW.getTime() - m * 60000);
    eq([0.5, 4, 59, 61, 60 * 30].map(m => formatAgo(ago(m), NOW)),
        ['just now', '4 min ago', '59 min ago', '1 h ago', '1 d ago']);
    eq(formatAgo(null, NOW), '');
});

// The shape of /api/oauth/usage for a Claude Enterprise seat with only a
// monthly cap ($18.02 of $300.00), trimmed to the fields that matter.
const ENTERPRISE = {
    five_hour: null, seven_day: null, seven_day_opus: null, seven_day_sonnet: null,
    extra_usage: {
        is_enabled: true, monthly_limit: 30000, used_credits: 1802.0,
        utilization: 6.006666666666667, currency: 'USD', decimal_places: 2,
    },
    limits: [],
    spend: {
        used: {amount_minor: 1802, currency: 'USD', exponent: 2},
        limit: {amount_minor: 30000, currency: 'USD', exponent: 2},
        percent: 6, enabled: true,
    },
};

test('an Enterprise seat leads with its monthly limit', () => {
    const u = parseUsage(ENTERPRISE);
    eq(u.session, null);
    eq(u.weekly, null);
    eq(u.extra, {used: 18.02, limit: 300, currency: 'USD'});
    const m = monthlyWindow(u, NOW);
    eq(Math.round(m.percent * 1000) / 1000, 6.007);
    eq(m.resetsAt.toISOString(), nextMonthStart(NOW).toISOString());
    const p = primaryWindow(u, NOW);
    eq([p.key, p.label], ['monthly', 'Monthly']);
    eq(p.hours, monthHours(m.resetsAt));
});

test('the spend block alone is enough', () => {
    const u = parseUsage({
        five_hour: null, seven_day: null, extra_usage: null,
        spend: {
            used: {amount_minor: 4550, currency: 'EUR', exponent: 2},
            limit: {amount_minor: 10000, currency: 'EUR', exponent: 2}, enabled: true,
        },
    });
    eq(u.extra, {used: 45.5, limit: 100, currency: 'EUR'});
    eq(primaryWindow(u, NOW).key, 'monthly');
    eq(parseSpend({enabled: false, used: {amount_minor: 1}}), null);
    eq(parseSpend(null), null);
});

test('extra usage on top of a plan is not the limit', () => {
    const u = parseUsage({
        five_hour: {utilization: 30, resets_at: '2030-01-01T00:00:00Z'},
        extra_usage: {is_enabled: true, monthly_limit: 30000, used_credits: 1802},
    });
    eq(monthlyWindow(u, NOW), null);
    eq(primaryWindow(u, NOW).key, 'session');
});

test('no cap means no monthly limit', () => {
    const u = parseUsage({five_hour: null, seven_day: null, extra_usage: {is_enabled: true, used_credits: 500}});
    eq(monthlyWindow(u, NOW), null);
    eq(primaryWindow(u, NOW), null);
});

test('month boundaries are UTC', () => {
    eq(nextMonthStart(new Date('2026-02-10T08:00:00Z')).toISOString(), '2026-03-01T00:00:00.000Z');
    eq(nextMonthStart(new Date('2026-12-31T23:59:59Z')).toISOString(), '2027-01-01T00:00:00.000Z');
    eq(monthHours(new Date('2026-03-01T00:00:00Z')), 28 * 24);
});

test('a monthly limit forecasts like any window', () => {
    // 20 days into a 31-day month with 80% spent: runs out before the reset.
    const now = new Date('2026-12-21T00:00:00Z');
    const f = forecast({percent: 80, resetsAt: nextMonthStart(now)}, 31 * 24, now);
    eq([f.state, f.basis], ['hot', 'average']);
});

test('monthly money helpers', () => {
    eq([formatMoneyCompact(300), formatMoneyCompact(18.02), formatMoneyCompact(45, 'EUR'), formatMoneyCompact(300, 'CAD')],
        ['$300', '$18.02', '€45', '300 CAD']);
    const now = new Date('2026-12-20T12:00:00Z');
    const reset = new Date('2027-01-01T00:00:00Z');
    const extra = {used: 18.02, limit: 300, currency: 'USD'};
    // 281.98 left over 11.5 days; the last day counts as a whole day.
    eq(dailyBudget(extra, reset, now).toFixed(3), (281.98 / 11.5).toFixed(3));
    eq(dailyBudget(extra, reset, new Date(reset.getTime() - 3600e3)).toFixed(2), '281.98');
    eq(dailyBudget({used: 300, limit: 300}, reset, now), null);
    eq(dailyBudget({used: 5, limit: null}, reset, now), null);
    eq(formatSpendRate(4.2 / 300 * 100 / 24, 300), 'Spending $4.20 a day');
    eq([formatSpendRate(0, 300), formatSpendRate(null, 300)], ['Idle lately', '']);
});

test('tightestWeekly shows the limit that runs out first, else the fullest or the total', () => {
    const now = new Date('2026-12-26T00:00:00Z');
    // Half the week has passed.
    const resetsAt = new Date(now.getTime() + 84 * 3600e3);
    const limit = (name, percent, at = resetsAt) => ({name, percent, resetsAt: at});
    const find = (...limits) => {
        const l = tightestWeekly(limits, now);
        return l && [l.name, Boolean(l.runsOutAt)];
    };
    eq(find(), null);
    eq(find(limit('All', 46), limit('Opus', 50)), ['All', false], 'at or under pace');
    eq(find(limit('All', 60), limit('Opus', 76)), ['Opus', true]);
    eq(find(limit('All', 100), limit('Opus', 90)), ['All', true], 'already reached');
    eq(find(limit('All', 40), limit('Opus', 90, null)), ['Opus', false], 'high, with no reset time');
    // 80% halfway: the rest takes a quarter as long as it took so far.
    eq(tightestWeekly([limit('Opus', 80)], now).runsOutAt.toISOString(), '2026-12-26T21:00:00.000Z');
    // Early in the week the average says little.
    eq(find(limit('All', 40, new Date(now.getTime() + 150 * 3600e3))), ['All', false], 'too early');
});

print(`\n${passes} passed, ${failures} failed`);
if (failures > 0)
    System.exit(1);
