// SPDX-License-Identifier: MIT
//
// Pure helpers for turning a usage response into something the UI can draw.
// This module has no GNOME imports so it can be unit tested with plain gjs.

const MODEL_ALIASES = [
    {key: 'fable', label: 'Fable', match: ['fable', 'mythos']},
    {key: 'opus', label: 'Opus', match: ['opus']},
    {key: 'sonnet', label: 'Sonnet', match: ['sonnet']},
    {key: 'design', label: 'Design', match: ['design', 'omelette']},
];

/** Models with their own weekly limit, in display order. */
export const MODELS = MODEL_ALIASES.map(({key, label}) => ({key, label}));

const LEGACY_MODEL_FIELDS = {
    fable: 'seven_day_fable',
    opus: 'seven_day_opus',
    sonnet: 'seven_day_sonnet',
    design: 'seven_day_omelette',
};

/**
 * Normalizes a utilization value that may be a number, a numeric string or a
 * string with a trailing percent sign. Returns null when it cannot be read.
 *
 * @param {*} value raw value from the API
 * @returns {number|null} percentage in the range the API used (usually 0-100)
 */
export function parseUtilization(value) {
    if (typeof value === 'number')
        return Number.isFinite(value) ? value : null;
    if (typeof value === 'string') {
        const cleaned = value.trim().replace(/%$/, '');
        if (cleaned === '')
            return null;
        const n = Number(cleaned);
        return Number.isFinite(n) ? n : null;
    }
    return null;
}

/**
 * Parses a reset timestamp, which the API sends as an ISO 8601 string or as
 * seconds since the epoch.
 *
 * @param {*} value raw value
 * @returns {Date|null}
 */
export function parseResetTime(value) {
    if (typeof value === 'number' && Number.isFinite(value)) {
        const ms = value > 1e12 ? value : value * 1000;
        return new Date(ms);
    }
    if (typeof value === 'string' && value !== '') {
        const d = new Date(value);
        return Number.isNaN(d.getTime()) ? null : d;
    }
    return null;
}

function parseWindow(obj) {
    if (!obj || typeof obj !== 'object')
        return null;
    const percent = parseUtilization(obj.utilization ?? obj.percent);
    if (percent === null)
        return null;
    return {percent, resetsAt: parseResetTime(obj.resets_at)};
}

function modelKeyFor(model) {
    const id = String(model?.id ?? '').toLowerCase();
    const name = String(model?.display_name ?? '').toLowerCase();
    for (const alias of MODEL_ALIASES) {
        if (alias.match.some(m => name === m || id.includes(m)))
            return alias;
    }
    return null;
}

/**
 * Parses the JSON body of a usage request into a plain object.
 *
 * The response has a five_hour window, a seven_day window and per-model weekly
 * windows. Newer responses report per-model windows in a `limits` array and
 * leave the legacy seven_day_<model> fields null, so `limits` wins when both
 * are present.
 *
 * @param {object} json decoded response body
 * @returns {{
 *   session: {percent: number, resetsAt: Date|null}|null,
 *   weekly: {percent: number, resetsAt: Date|null}|null,
 *   models: Array<{key: string, label: string, percent: number, resetsAt: Date|null}>,
 *   extra: {used: number, limit: number|null, currency: string}|null,
 * }}
 */
export function parseUsage(json) {
    if (!json || typeof json !== 'object' || Array.isArray(json))
        throw new Error('Usage response is not a JSON object');

    const session = parseWindow(json.five_hour);
    const weekly = parseWindow(json.seven_day);

    const models = new Map();
    for (const alias of MODEL_ALIASES) {
        const w = parseWindow(json[LEGACY_MODEL_FIELDS[alias.key]]);
        if (w)
            models.set(alias.key, {key: alias.key, label: alias.label, ...w});
    }

    if (Array.isArray(json.limits)) {
        for (const limit of json.limits) {
            if (limit?.kind !== 'weekly_scoped')
                continue;
            const alias = modelKeyFor(limit?.scope?.model);
            if (!alias)
                continue;
            const percent = parseUtilization(limit.percent ?? limit.utilization);
            if (percent === null)
                continue;
            models.set(alias.key, {
                key: alias.key,
                label: limit.scope.model.display_name || alias.label,
                percent,
                resetsAt: parseResetTime(limit.resets_at) ??
                    models.get(alias.key)?.resetsAt ?? null,
            });
        }
    }

    const extra = parseExtraUsage(json.extra_usage) ?? parseSpend(json.spend);

    return {
        session,
        weekly,
        models: MODEL_ALIASES.map(a => models.get(a.key)).filter(Boolean),
        extra,
    };
}

/**
 * Parses extra usage (pay-as-you-go spend beyond the plan). Amounts arrive in
 * minor units (cents) and are returned in major units.
 *
 * @param {object|null|undefined} obj extra usage or spend-limit object
 * @returns {{used: number, limit: number|null, currency: string}|null}
 */
export function parseExtraUsage(obj) {
    if (!obj || typeof obj !== 'object' || obj.is_enabled !== true)
        return null;
    const used = Number(obj.used_credits);
    if (!Number.isFinite(used))
        return null;
    const rawLimit = Number(obj.monthly_credit_limit ?? obj.monthly_limit);
    return {
        used: used / 100,
        limit: Number.isFinite(rawLimit) && rawLimit > 0 ? rawLimit / 100 : null,
        currency: typeof obj.currency === 'string' && obj.currency ? obj.currency : 'USD',
    };
}

/**
 * Parses the newer `spend` block, whose amounts are minor units with an
 * exponent: {used: {amount_minor: 1802, exponent: 2, currency: 'USD'}, ...}.
 *
 * @param {object|null|undefined} obj spend object
 * @returns {{used: number, limit: number|null, currency: string}|null}
 */
export function parseSpend(obj) {
    if (!obj || typeof obj !== 'object' || obj.enabled === false)
        return null;
    const money = m => {
        if (!m || typeof m !== 'object')
            return null;
        const minor = Number(m.amount_minor);
        if (m.amount_minor === null || m.amount_minor === undefined || !Number.isFinite(minor))
            return null;
        const exponent = Number.isFinite(Number(m.exponent)) && m.exponent !== null ? Number(m.exponent) : 2;
        return {amount: minor / 10 ** exponent, currency: typeof m.currency === 'string' ? m.currency : ''};
    };
    const used = money(obj.used);
    if (!used)
        return null;
    const limit = money(obj.limit);
    return {
        used: used.amount,
        limit: limit && limit.amount > 0 ? limit.amount : null,
        currency: used.currency || limit?.currency || 'USD',
    };
}

/**
 * The start of the next calendar month in UTC, when a monthly spend limit
 * resets. The usage response carries no reset time for it, and claude.ai
 * shows the reset at midnight UTC on the 1st.
 *
 * @param {Date} [now] current time, for tests
 * @returns {Date}
 */
export function nextMonthStart(now = new Date()) {
    return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
}

/**
 * Length in hours of the month that ends at `resetsAt`.
 *
 * @param {Date} resetsAt start of the next month
 * @returns {number}
 */
export function monthHours(resetsAt) {
    const start = Date.UTC(resetsAt.getUTCFullYear(), resetsAt.getUTCMonth() - 1, 1);
    return (resetsAt.getTime() - start) / 3600e3;
}

/**
 * The monthly spend limit, for plans whose only limit it is, such as a Claude
 * Enterprise seat with a monthly cap. Null when the plan has a session or
 * weekly window: there the spend is extra usage on top.
 *
 * @param {ReturnType<typeof parseUsage>} usage parsed usage
 * @param {Date} [now] current time, for tests
 * @returns {{percent: number, resetsAt: Date}|null}
 */
export function monthlyWindow(usage, now = new Date()) {
    const extra = usage?.extra;
    if (!usage || usage.session || usage.weekly || !extra?.limit)
        return null;
    return {percent: (extra.used / extra.limit) * 100, resetsAt: nextMonthStart(now)};
}

const SESSION_HOURS = 5;
const WEEK_HOURS = 7 * 24;

/**
 * Picks the window that the top bar should show: the 5-hour session when the
 * plan has one, otherwise the weekly window, otherwise the monthly spend limit.
 *
 * @param {ReturnType<typeof parseUsage>} usage parsed usage
 * @param {Date} [now] current time, for tests
 * @returns {{percent: number, resetsAt: Date|null, label: string, key: string, hours: number}|null}
 */
export function primaryWindow(usage, now = new Date()) {
    if (usage?.session)
        return {...usage.session, label: 'Session', key: 'session', hours: SESSION_HOURS};
    if (usage?.weekly)
        return {...usage.weekly, label: 'Weekly', key: 'weekly', hours: WEEK_HOURS};
    const monthly = monthlyWindow(usage, now);
    if (monthly)
        return {...monthly, label: 'Monthly', key: 'monthly', hours: monthHours(monthly.resetsAt)};
    return null;
}

/**
 * Formats a duration until `date` as a short countdown such as "2h 14m",
 * "3d 4h" or "now".
 *
 * @param {Date|null} date target time
 * @param {Date} [now] current time, for tests
 * @returns {string}
 */
export function formatCountdown(date, now = new Date()) {
    if (!date)
        return '';
    const totalMin = Math.round((date.getTime() - now.getTime()) / 60000);
    if (totalMin <= 0)
        return 'now';
    const days = Math.floor(totalMin / 1440);
    const hours = Math.floor((totalMin % 1440) / 60);
    const minutes = totalMin % 60;
    if (days > 0)
        return hours > 0 ? `${days}d ${hours}h` : `${days}d`;
    if (hours > 0)
        return minutes > 0 ? `${hours}h ${minutes}m` : `${hours}h`;
    return `${minutes}m`;
}

/**
 * Fraction of a window that has elapsed, from 0 to 1, given its reset time
 * and length. Used to draw the pace marker on a bar.
 *
 * @param {Date|null} resetsAt when the window resets
 * @param {number} lengthHours window length in hours
 * @param {Date} [now] current time, for tests
 * @returns {number|null}
 */
export function elapsedFraction(resetsAt, lengthHours, now = new Date()) {
    if (!resetsAt)
        return null;
    const lengthMs = lengthHours * 3600 * 1000;
    const remaining = resetsAt.getTime() - now.getTime();
    const f = 1 - remaining / lengthMs;
    return Math.min(1, Math.max(0, f));
}

/**
 * Severity bucket for a percentage, used for colors.
 *
 * @param {number} percent used percentage
 * @returns {'ok'|'warn'|'high'|'critical'}
 */
export function severity(percent) {
    if (percent >= 95)
        return 'critical';
    if (percent >= 90)
        return 'high';
    if (percent >= 75)
        return 'warn';
    return 'ok';
}

/**
 * Returns the thresholds that `percent` has crossed since `previous`, so each
 * notification fires once per climb.
 *
 * @param {number|null} previous last seen percentage (null on first fetch)
 * @param {number} percent current percentage
 * @param {number[]} thresholds thresholds to watch
 * @returns {number[]} crossed thresholds, highest last
 */
export function crossedThresholds(previous, percent, thresholds) {
    const prev = previous ?? 0;
    return [...thresholds]
        .filter(t => Number.isFinite(t) && t > 0)
        .sort((a, b) => a - b)
        .filter(t => prev < t && percent >= t);
}

/**
 * Formats a percentage for display, as used or as remaining.
 *
 * @param {number} percent used percentage
 * @param {boolean} showRemaining show what is left instead of what is used
 * @returns {string}
 */
export function formatPercent(percent, showRemaining = false) {
    const value = showRemaining ? Math.max(0, 100 - percent) : percent;
    return `${Math.round(value)}%`;
}

/**
 * Formats money in major units.
 *
 * @param {number} amount amount in major units
 * @param {string} currency ISO currency code
 * @returns {string}
 */
export function formatMoney(amount, currency = 'USD') {
    const symbols = {USD: '$', EUR: '€', GBP: '£'};
    const sym = symbols[currency];
    const n = amount.toFixed(2);
    return sym ? `${sym}${n}` : `${n} ${currency}`;
}

/**
 * Formats money without cents when they are zero: "$300", "$18.02".
 *
 * @param {number} amount amount in major units
 * @param {string} currency ISO currency code
 * @returns {string}
 */
export function formatMoneyCompact(amount, currency = 'USD') {
    return formatMoney(amount, currency).replace(/\.00(?=$| )/, '');
}

/**
 * What is left of a spend limit per remaining day, to last until the reset.
 * The last day counts as a whole day.
 *
 * @param {{used: number, limit: number|null}} extra spend and its limit
 * @param {Date} resetsAt when the limit resets
 * @param {Date} [now] current time, for tests
 * @returns {number|null} null once the limit is spent or the reset has passed
 */
export function dailyBudget(extra, resetsAt, now = new Date()) {
    if (!extra?.limit)
        return null;
    const left = extra.limit - extra.used;
    const days = (resetsAt.getTime() - now.getTime()) / 86400e3;
    if (left <= 0 || days <= 0)
        return null;
    return left / Math.max(1, days);
}

/**
 * Formats a burn rate as spend per day: "Spending $4.20 a day".
 *
 * @param {number|null} ratePerHour percentage points of the limit per hour
 * @param {number} limit the spend limit, in major units
 * @param {string} currency ISO currency code
 * @returns {string}
 */
export function formatSpendRate(ratePerHour, limit, currency = 'USD') {
    if (ratePerHour === null || ratePerHour === undefined)
        return '';
    const perDay = ratePerHour * 24 / 100 * limit;
    if (perDay < 0.005)
        return 'Idle lately';
    return `Spending ${formatMoney(perDay, currency)} a day`;
}

/**
 * Reads the access token out of a Claude Code credentials file.
 *
 * @param {string} text file contents
 * @param {Date} [now] current time, for tests
 * @returns {{accessToken: string, expiresAt: Date|null, expired: boolean, plan: string|null}}
 */
export function parseCredentials(text, now = new Date()) {
    let json;
    try {
        json = JSON.parse(text);
    } catch {
        throw new Error('Claude Code credentials file is not valid JSON');
    }
    const oauth = json?.claudeAiOauth;
    if (!oauth || typeof oauth.accessToken !== 'string' || oauth.accessToken === '')
        throw new Error('Claude Code credentials file has no access token');
    const expiresAt = parseResetTime(oauth.expiresAt);
    return {
        accessToken: oauth.accessToken,
        expiresAt,
        expired: expiresAt ? expiresAt.getTime() <= now.getTime() : false,
        plan: typeof oauth.subscriptionType === 'string' ? oauth.subscriptionType : null,
    };
}

/**
 * Chooses the organization to read usage for, from a claude.ai organizations
 * list: the saved one if it is still there, else the first with chat access.
 *
 * @param {Array<{uuid: string, name?: string, capabilities?: string[]}>} orgs organizations
 * @param {string} [current] saved organization id
 * @returns {{uuid: string, name?: string}|null}
 */
export function pickOrganization(orgs, current = '') {
    if (!Array.isArray(orgs) || orgs.length === 0)
        return null;
    if (current) {
        const match = orgs.find(o => o?.uuid === current);
        if (match)
            return match;
    }
    return orgs.find(o => Array.isArray(o?.capabilities) && o.capabilities.includes('chat')) ??
        orgs[0];
}

/**
 * Forecasts whether a window will run out before it resets.
 *
 * With `ratePerHour`, the recent burn rate from the usage history, the
 * forecast assumes usage keeps climbing at that rate. Without it (history too
 * thin to say), it assumes usage continues at the average rate so far.
 *
 * @param {{percent: number, resetsAt: Date|null}|null} window usage window
 * @param {number} lengthHours window length in hours
 * @param {Date} [now] current time, for tests
 * @param {number|null} [ratePerHour] recent rate in percentage points per hour
 * @returns {{state: 'limited'|'hot'|'steady'|'cool', hitsLimitAt?: Date, basis?: 'recent'|'average'}|null}
 *   limited: already at 100%; hot: will hit the limit before reset (with the
 *   time it would); steady: will last; cool: well under pace. `basis` says
 *   which rate the forecast used.
 */
export function forecast(window, lengthHours, now = new Date(), ratePerHour = null) {
    if (!window?.resetsAt)
        return null;
    if (window.percent >= 100)
        return {state: 'limited'};
    const lengthMs = lengthHours * 3600 * 1000;
    const remainingMs = window.resetsAt.getTime() - now.getTime();
    const elapsedMs = lengthMs - remainingMs;
    if (remainingMs <= 0 || elapsedMs <= 0 || remainingMs > lengthMs)
        return null;
    const recent = Number.isFinite(ratePerHour) && ratePerHour >= 0;
    const basis = recent ? 'recent' : 'average';
    if (window.percent <= 0 && !(recent && ratePerHour > 0))
        return {state: 'cool', basis};

    let msToLimit;
    if (recent)
        msToLimit = ratePerHour > 0 ? (100 - window.percent) / ratePerHour * 3600e3 : Infinity;
    else
        msToLimit = (100 - window.percent) * elapsedMs / window.percent;
    if (msToLimit < remainingMs)
        return {state: 'hot', hitsLimitAt: new Date(now.getTime() + msToLimit), basis};
    const elapsedFrac = elapsedMs / lengthMs;
    return {state: window.percent / 100 < elapsedFrac * 0.6 ? 'cool' : 'steady', basis};
}

/**
 * Decides whether a window reset deserves a "fresh again" notification: the
 * previous window must have peaked at or above `minPeak`, and its last reading
 * must be recent enough that the news is not stale (within one window length).
 *
 * @param {{peak: number, lastAt: Date}|null} reset what recordSample reported
 * @param {number} minPeak lowest peak worth a notification
 * @param {number} lengthHours window length in hours
 * @param {Date} [now] current time, for tests
 * @returns {boolean}
 */
export function shouldNotifyReset(reset, minPeak, lengthHours, now = new Date()) {
    if (!reset || !Number.isFinite(reset.peak) || reset.peak < minPeak)
        return false;
    return now.getTime() - reset.lastAt.getTime() <= lengthHours * 3600 * 1000;
}

/**
 * Formats how long ago `date` was: "just now", "4 min ago", "2 h ago".
 *
 * @param {Date|null} date past time
 * @param {Date} [now] current time, for tests
 * @returns {string}
 */
export function formatAgo(date, now = new Date()) {
    if (!date)
        return '';
    const mins = Math.floor((now.getTime() - date.getTime()) / 60000);
    if (mins < 1)
        return 'just now';
    if (mins < 60)
        return `${mins} min ago`;
    const hours = Math.floor(mins / 60);
    if (hours < 24)
        return `${hours} h ago`;
    return `${Math.floor(hours / 24)} d ago`;
}

// An average over the first stretch of a week says little about the rest of it,
// so a weekly limit is not said to run out before this much of it is used.
const WEEKLY_FORECAST_FROM = 50;

/**
 * The one weekly limit to show in the menu: the one that runs out first if any
 * does before it resets, else the fullest once it runs high, else the first.
 *
 * @param {Array<{name: string, percent: number, resetsAt: Date|null}>} limits limits in menu order
 * @param {Date} [now] current time, for tests
 * @returns {{name: string, percent: number, resetsAt: Date|null, runsOutAt: Date|null}|null}
 *   `runsOutAt` is when it runs out at the week's average rate, now if it
 *   already has, or null when it lasts until the reset
 */
export function tightestWeekly(limits, now = new Date()) {
    if (!limits.length)
        return null;
    const rated = limits.map(limit => {
        let runsOutAt = null;
        if (limit.percent >= 100)
            runsOutAt = now;
        else if (limit.percent >= WEEKLY_FORECAST_FROM)
            runsOutAt = forecast(limit, WEEK_HOURS, now)?.hitsLimitAt ?? null;
        return {...limit, runsOutAt};
    });
    const short = rated.filter(l => l.runsOutAt);
    if (short.length)
        return short.reduce((a, b) => (b.runsOutAt < a.runsOutAt ? b : a));
    const fullest = rated.reduce((a, b) => (b.percent > a.percent ? b : a));
    return fullest.percent >= 75 ? fullest : rated[0];
}
