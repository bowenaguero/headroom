// SPDX-License-Identifier: MIT
// Run with: gjs -m tests/panel.test.js

import System from 'system';

import {
    AUTO, accumulateScroll, cycleChoice, panelChoices, panelLimitOptions, resolvePanelChoice,
} from '../headroom@bowenaguero.github.io/lib/panel.js';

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

const RESET = new Date('2026-12-21T05:00:00Z');
const USAGE = {
    session: {percent: 20, resetsAt: RESET},
    weekly: {percent: 45, resetsAt: RESET},
    models: [
        {key: 'opus', label: 'Opus', percent: 70, resetsAt: RESET},
        {key: 'sonnet', label: 'Sonnet', percent: 10, resetsAt: null},
    ],
    extra: null,
};
const keys = choices => choices.map(c => c.key);

test('panelChoices lists session, weekly, then models', () => {
    const choices = panelChoices(USAGE);
    eq(keys(choices), ['session', 'weekly', 'model:opus', 'model:sonnet']);
    eq(choices.map(c => c.tag), ['', 'Week', 'Opus', 'Sonnet']);
    eq(choices[2].percent, 70);
    eq(choices[0].hours, 5);
    eq(choices[1].hours, 168);
});

test('panelChoices can leave models out', () => {
    eq(keys(panelChoices(USAGE, {models: false})), ['session', 'weekly']);
});

test('panelChoices skips missing windows', () => {
    eq(keys(panelChoices({...USAGE, session: null})), ['weekly', 'model:opus', 'model:sonnet']);
    eq(panelChoices(null), []);
    eq(panelChoices({session: null, weekly: null, models: []}), []);
});

test('panelChoices offers the monthly limit only on a monthly-only plan', () => {
    const now = new Date('2026-12-20T12:00:00Z');
    const monthlyOnly = {session: null, weekly: null, models: [], extra: {used: 18, limit: 300, currency: 'USD'}};
    const choices = panelChoices(monthlyOnly, {now});
    eq(keys(choices), ['monthly']);
    eq(choices[0].tag, 'Month');
    eq(choices[0].hours, 31 * 24);
    eq(keys(panelChoices({...USAGE, extra: {used: 18, limit: 300, currency: 'USD'}}, {now})),
        ['session', 'weekly', 'model:opus', 'model:sonnet']);
});

test('resolvePanelChoice follows the setting', () => {
    const choices = panelChoices(USAGE);
    eq(resolvePanelChoice(choices, 'model:opus').key, 'model:opus');
    eq(resolvePanelChoice(choices, 'weekly').key, 'weekly');
});

test('resolvePanelChoice automatic picks the session, then the week', () => {
    eq(resolvePanelChoice(panelChoices(USAGE), AUTO).key, 'session');
    eq(resolvePanelChoice(panelChoices({...USAGE, session: null}), AUTO).key, 'weekly');
});

test('resolvePanelChoice falls back when the choice is not reported', () => {
    eq(resolvePanelChoice(panelChoices(USAGE), 'model:fable').key, 'session');
    eq(resolvePanelChoice(panelChoices(USAGE, {models: false}), 'model:opus').key, 'session');
    eq(resolvePanelChoice(panelChoices(USAGE), '').key, 'session');
    eq(resolvePanelChoice([], 'weekly'), null);
});

test('cycleChoice steps forward and back, wrapping around', () => {
    const choices = panelChoices(USAGE);
    eq(cycleChoice(choices, 'session', 1), 'weekly');
    eq(cycleChoice(choices, 'weekly', 1), 'model:opus');
    eq(cycleChoice(choices, 'model:sonnet', 1), 'session');
    eq(cycleChoice(choices, 'session', -1), 'model:sonnet');
    eq(cycleChoice(choices, 'model:opus', -1), 'weekly');
});

test('cycleChoice moves one limit per call, whatever the step size', () => {
    eq(cycleChoice(panelChoices(USAGE), 'session', 3), 'weekly');
    eq(cycleChoice(panelChoices(USAGE), 'session', -2), 'model:sonnet');
});

test('cycleChoice starts from what is on show', () => {
    const choices = panelChoices(USAGE);
    eq(cycleChoice(choices, AUTO, 1), 'weekly');
    // A model that is no longer reported shows the session, so the next is weekly.
    eq(cycleChoice(choices, 'model:fable', 1), 'weekly');
});

test('cycleChoice has nothing to do with fewer than two limits', () => {
    eq(cycleChoice(panelChoices({session: USAGE.session, weekly: null, models: []}), AUTO, 1), null);
    eq(cycleChoice([], AUTO, 1), null);
    eq(cycleChoice(panelChoices(USAGE), 'session', 0), null);
});

test('accumulateScroll adds smooth deltas into whole steps', () => {
    let state = {steps: 0, pending: 0};
    const steps = [];
    for (const d of [0.3, 0.3, 0.3, 0.3]) {
        state = accumulateScroll(state.pending, d);
        steps.push(state.steps);
    }
    eq(steps, [0, 0, 0, 1]);
    if (Math.abs(state.pending - 0.2) > 1e-9)
        throw new Error(`pending ${state.pending}`);
});

test('accumulateScroll handles upward scrolls and direction changes', () => {
    eq(accumulateScroll(0, -1).steps, -1);
    const s = accumulateScroll(0.5, -0.7);
    eq(s.steps, 0);
    if (Math.abs(s.pending + 0.2) > 1e-9)
        throw new Error(`pending ${s.pending}`);
});

test('accumulateScroll ignores bad input', () => {
    eq(accumulateScroll(0.4, NaN), {steps: 0, pending: 0.4});
});

test('panelLimitOptions names every value', () => {
    const options = panelLimitOptions();
    eq(options.slice(0, 3).map(([v]) => v), [AUTO, 'session', 'weekly']);
    const values = options.map(([v]) => v);
    for (const v of ['model:opus', 'model:sonnet']) {
        if (!values.includes(v))
            throw new Error(`missing ${v}`);
    }
    eq(new Set(values).size, values.length, 'unique values');
});

print(`\n${passes} passed, ${failures} failed`);
if (failures)
    System.exit(1);
