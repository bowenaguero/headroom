// SPDX-License-Identifier: MIT
//
// Pure helpers for the top bar indicator: which limit it shows, and how
// scrolling over it moves between limits. No GNOME imports, so this can be
// unit tested with plain gjs.

import {MODELS, monthHours, monthlyWindow} from './usage.js';

/** The `panel-limit` value that follows the most pressing window. */
export const AUTO = 'auto';

const MODEL_PREFIX = 'model:';

/**
 * Lists the limits the top bar can show, in scroll order: the session, the
 * weekly limit, then each per-model weekly limit.
 *
 * @param {object|null} usage parsed usage, as from parseUsage
 * @param {object} [options]
 * @param {boolean} [options.models] include per-model limits
 * @returns {Array<{key: string, label: string, tag: string, percent: number, resetsAt: Date|null, hours: number}>}
 *   `tag` is the short name drawn next to the percentage ('' for the session,
 *   and for the monthly limit, which is the only limit on its plan)
 */
export function panelChoices(usage, {models = true, now = new Date()} = {}) {
    const choices = [];
    // Only on a plan whose one limit is a monthly spend cap.
    const monthly = monthlyWindow(usage, now);
    if (monthly)
        choices.push({...monthly, key: 'monthly', label: 'Monthly', tag: '', hours: monthHours(monthly.resetsAt)});
    if (usage?.session)
        choices.push({...usage.session, key: 'session', label: 'Session', tag: '', hours: 5});
    if (usage?.weekly)
        choices.push({...usage.weekly, key: 'weekly', label: 'Weekly', tag: 'Week', hours: 7 * 24});
    if (models) {
        for (const m of usage?.models ?? [])
            choices.push({...m, key: `${MODEL_PREFIX}${m.key}`, label: m.label, tag: m.label, hours: 7 * 24});
    }
    return choices;
}

/**
 * Lists every `panel-limit` value with a name for it, for the preferences.
 *
 * @returns {Array<[string, string]>} value and title pairs
 */
export function panelLimitOptions() {
    return [
        [AUTO, 'Automatic'],
        ['session', 'Session'],
        ['weekly', 'Weekly'],
        ['monthly', 'Monthly spend'],
        ...MODELS.map(m => [`${MODEL_PREFIX}${m.key}`, `${m.label} weekly`]),
    ];
}

/**
 * Picks the limit to show for a `panel-limit` value. A choice that is not on
 * offer right now (a model that stopped reporting, or per-model limits turned
 * off) falls back to the automatic pick, without forgetting the choice.
 *
 * @param {Array<object>} choices from panelChoices
 * @param {string} selected `panel-limit` value
 * @returns {object|null}
 */
export function resolvePanelChoice(choices, selected) {
    if (selected && selected !== AUTO) {
        const match = choices.find(c => c.key === selected);
        if (match)
            return match;
    }
    return choices[0] ?? null;
}

/**
 * Steps from the limit on show to the next or previous one, wrapping around.
 *
 * @param {Array<object>} choices from panelChoices
 * @param {string} selected current `panel-limit` value
 * @param {number} step +1 for the next limit, -1 for the previous
 * @returns {string|null} the new `panel-limit` value, or null when there is
 *   nothing to switch to
 */
export function cycleChoice(choices, selected, step) {
    if (choices.length < 2 || !step)
        return null;
    const current = resolvePanelChoice(choices, selected);
    const i = choices.indexOf(current);
    const n = choices.length;
    const next = (((i + Math.sign(step)) % n) + n) % n;
    return choices[next].key;
}

/**
 * Turns scroll input into whole steps. Wheels send one discrete step per
 * notch; touchpads send small smooth deltas that add up, so one swipe does
 * not skip past several limits.
 *
 * @param {number} pending smooth delta carried over from earlier events
 * @param {number} delta this event's vertical delta (positive is down)
 * @returns {{steps: number, pending: number}}
 */
export function accumulateScroll(pending, delta) {
    if (!Number.isFinite(delta))
        return {steps: 0, pending};
    const total = pending + delta;
    const steps = Math.trunc(total);
    return {steps, pending: total - steps};
}
