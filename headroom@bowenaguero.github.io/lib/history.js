// SPDX-License-Identifier: MIT
//
// A small local log of usage readings, one series per limit window, used to
// draw the history line in the menu, estimate the recent burn rate and spot
// when a window resets. Pure functions only, so it can be tested with plain
// gjs; the extension reads and writes the JSON file.

export const HISTORY_VERSION = 1;

// Most samples kept per window. At the shortest refresh interval a week has
// about 10,000 readings; older ones are thinned out to stay under this.
export const MAX_SAMPLES = 400;

// Readings closer together than this replace the previous one instead of
// adding a point, so manual refreshes do not crowd the log.
const MIN_SPACING_MS = 30 * 1000;

// A later reset time counts as a new window only when it moves by more than
// this, so small changes in how the API rounds the time are ignored.
const RESET_SHIFT_MS = 15 * 60 * 1000;

// Without reset times, a drop of this many points means the window reset.
const RESET_DROP = 10;

/**
 * Returns an empty history.
 *
 * @returns {{version: number, windows: object}}
 */
export function emptyHistory() {
    return {version: HISTORY_VERSION, windows: {}};
}

function validSample(s) {
    return s && Number.isFinite(s.t) && Number.isFinite(s.p);
}

/**
 * Reads a history file, returning an empty history for anything unreadable
 * or from another format version.
 *
 * @param {string|null} text file contents
 * @returns {{version: number, windows: object}}
 */
export function parseHistory(text) {
    let json;
    try {
        json = JSON.parse(text);
    } catch {
        return emptyHistory();
    }
    if (!json || json.version !== HISTORY_VERSION || typeof json.windows !== 'object' || !json.windows)
        return emptyHistory();
    const history = emptyHistory();
    for (const [key, w] of Object.entries(json.windows)) {
        if (!w || !Array.isArray(w.samples))
            continue;
        const samples = w.samples.filter(validSample).sort((a, b) => a.t - b.t);
        history.windows[key] = {
            resetsAt: Number.isFinite(w.resetsAt) ? w.resetsAt : null,
            samples,
        };
    }
    return history;
}

/**
 * Serializes a history for saving.
 *
 * @param {{version: number, windows: object}} history history
 * @returns {string}
 */
export function serializeHistory(history) {
    return JSON.stringify(history);
}

/**
 * Thins samples to at most `max`, keeping the newest ones at full detail and
 * dropping every other sample from the oldest half until it fits.
 *
 * @param {Array<{t: number, p: number}>} samples sorted samples
 * @param {number} max most samples to keep
 * @returns {Array<{t: number, p: number}>}
 */
export function thinSamples(samples, max = MAX_SAMPLES) {
    let out = samples;
    while (out.length > max && max >= 2) {
        const half = Math.floor(out.length / 2);
        const old = out.slice(0, half).filter((_s, i) => i % 2 === 0);
        out = [...old, ...out.slice(half)];
    }
    return out;
}

/**
 * Whether a new reading belongs to a different window than the stored one.
 *
 * @param {{resetsAt: number|null, samples: Array}} stored stored window
 * @param {number} percent new reading
 * @param {number|null} resetsAt new reset time in ms
 * @param {number} now current time in ms
 * @returns {boolean}
 */
export function isNewWindow(stored, percent, resetsAt, now) {
    if (!stored || stored.samples.length === 0)
        return false;
    const last = stored.samples[stored.samples.length - 1];
    if (stored.resetsAt !== null) {
        // The stored window has run out.
        if (now >= stored.resetsAt)
            return true;
        if (resetsAt !== null && resetsAt - stored.resetsAt > RESET_SHIFT_MS)
            return true;
    }
    return last.p - percent >= RESET_DROP;
}

/**
 * Adds a reading to the history and returns the updated history, plus what
 * the previous window looked like if this reading starts a new one.
 *
 * Samples older than the window length are dropped: the log only ever holds
 * the current window.
 *
 * @param {{version: number, windows: object}} history current history (not modified)
 * @param {string} key window key, such as 'session' or 'weekly'
 * @param {{percent: number, resetsAt: Date|null}} window the new reading
 * @param {number} lengthHours window length in hours
 * @param {Date} [now] current time, for tests
 * @returns {{history: object, reset: {peak: number, last: number, lastAt: Date}|null}}
 */
export function recordSample(history, key, window, lengthHours, now = new Date()) {
    const t = now.getTime();
    const resetsAt = window.resetsAt ? window.resetsAt.getTime() : null;
    const stored = history.windows[key] ?? {resetsAt: null, samples: []};
    let samples = stored.samples;
    let reset = null;

    if (isNewWindow(stored, window.percent, resetsAt, t)) {
        const last = samples[samples.length - 1];
        reset = {
            peak: Math.max(...samples.map(s => s.p)),
            last: last.p,
            lastAt: new Date(last.t),
        };
        samples = [];
    }

    const maxAge = lengthHours * 3600 * 1000;
    samples = samples.filter(s => s.t <= t && t - s.t <= maxAge);
    const last = samples[samples.length - 1];
    if (last && t - last.t < MIN_SPACING_MS)
        samples = samples.slice(0, -1);
    samples = thinSamples([...samples, {t, p: window.percent}]);

    return {
        history: {
            ...history,
            windows: {...history.windows, [key]: {resetsAt, samples}},
        },
        reset,
    };
}

/**
 * Samples of a window that are still current, oldest first.
 *
 * @param {{windows: object}} history history
 * @param {string} key window key
 * @param {number} lengthHours window length in hours
 * @param {Date} [now] current time, for tests
 * @returns {Array<{t: number, p: number}>}
 */
export function samplesFor(history, key, lengthHours, now = new Date()) {
    const stored = history?.windows?.[key];
    if (!stored)
        return [];
    const t = now.getTime();
    if (stored.resetsAt !== null && t >= stored.resetsAt)
        return [];
    const maxAge = lengthHours * 3600 * 1000;
    return stored.samples.filter(s => s.t <= t && t - s.t <= maxAge);
}

/**
 * Estimates how fast usage is climbing, from a least-squares fit to the
 * readings of the last `spanMinutes`. Returns null when there is too little
 * recent data to say: fewer than `minSamples` readings, or readings covering
 * less than `minSpanMinutes`.
 *
 * @param {Array<{t: number, p: number}>} samples samples, oldest first
 * @param {Date} [now] current time, for tests
 * @param {object} [options] tuning
 * @param {number} [options.spanMinutes] how far back to look
 * @param {number} [options.minSpanMinutes] least time the readings must cover
 * @param {number} [options.minSamples] fewest readings to trust
 * @returns {number|null} percentage points per hour, never negative
 */
export function burnRate(samples, now = new Date(), {spanMinutes = 30, minSpanMinutes = 10, minSamples = 3} = {}) {
    const t = now.getTime();
    const recent = samples.filter(s => s.t <= t && t - s.t <= spanMinutes * 60000);
    if (recent.length < minSamples)
        return null;
    const span = recent[recent.length - 1].t - recent[0].t;
    if (span < minSpanMinutes * 60000)
        return null;

    // Fit in hours relative to the first sample to keep the numbers small.
    const xs = recent.map(s => (s.t - recent[0].t) / 3600e3);
    const ys = recent.map(s => s.p);
    const n = xs.length;
    const mx = xs.reduce((a, b) => a + b, 0) / n;
    const my = ys.reduce((a, b) => a + b, 0) / n;
    let num = 0;
    let den = 0;
    for (let i = 0; i < n; i++) {
        num += (xs[i] - mx) * (ys[i] - my);
        den += (xs[i] - mx) ** 2;
    }
    if (den === 0)
        return null;
    return Math.max(0, num / den);
}

/**
 * The recent burn rate of a window. A month is measured over the last day
 * instead of the last half hour, so one busy hour does not read as running out.
 *
 * @param {Array<{t: number, p: number}>} samples samples, oldest first
 * @param {string} key window key, such as 'session' or 'monthly'
 * @param {Date} [now] current time, for tests
 * @returns {number|null} percentage points per hour, never negative
 */
export function windowRate(samples, key, now = new Date()) {
    return key === 'monthly'
        ? burnRate(samples, now, {spanMinutes: 24 * 60, minSpanMinutes: 6 * 60})
        : burnRate(samples, now);
}

/**
 * Turns samples into line segments for drawing, with x and y from 0 to 1.
 * The x axis runs from the start of the window to its reset, and a gap
 * longer than `gapMs` between readings (the computer was asleep, or offline)
 * starts a new segment instead of drawing a line across it.
 *
 * @param {Array<{t: number, p: number}>} samples samples, oldest first
 * @param {Date|null} resetsAt when the window resets; null draws the last window length up to now
 * @param {number} lengthHours window length in hours
 * @param {number} gapMs longest gap to bridge
 * @param {Date} [now] current time, for tests
 * @returns {Array<Array<[number, number]>>}
 */
export function sparklineSegments(samples, resetsAt, lengthHours, gapMs, now = new Date()) {
    const lengthMs = lengthHours * 3600 * 1000;
    const end = resetsAt ? resetsAt.getTime() : now.getTime();
    const start = end - lengthMs;
    const segments = [];
    let current = null;
    let prevT = null;
    for (const s of samples) {
        if (s.t < start || s.t > end)
            continue;
        if (!current || s.t - prevT > gapMs) {
            current = [];
            segments.push(current);
        }
        const x = (s.t - start) / lengthMs;
        const y = Math.min(1, Math.max(0, s.p / 100));
        current.push([x, y]);
        prevT = s.t;
    }
    return segments;
}

/**
 * Formats a burn rate for display: per hour for the session, per day for
 * the week. Rates that round to zero read as "Idle".
 *
 * @param {number|null} ratePerHour percentage points per hour
 * @param {'hour'|'day'} unit unit to show
 * @returns {string}
 */
export function formatRate(ratePerHour, unit = 'hour') {
    if (ratePerHour === null || ratePerHour === undefined)
        return '';
    const value = unit === 'day' ? ratePerHour * 24 : ratePerHour;
    const rounded = value >= 10 ? Math.round(value) : Math.round(value * 10) / 10;
    if (rounded <= 0)
        return 'Idle lately';
    return `+${rounded}% per ${unit} lately`;
}
