// SPDX-License-Identifier: MIT
// Run with: gjs -m tests/status.test.js

import System from 'system';

import {parseStatus} from '../headroom@bowenaguero.github.io/lib/status.js';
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

const CODE = {name: 'Claude Code'};
const page = (status, incidents = [], extra = {}) => ({components: [{name: 'claude.ai', status: 'major_outage'}, {...CODE, status}], incidents, ...extra});
const incident = (extra = {}) => ({
    name: 'Elevated errors for multiple models', status: 'investigating', impact: 'major',
    created_at: '2026-12-07T07:30:15.950Z', components: [{name: 'claude.ai'}, CODE], ...extra,
});

test('nothing is wrong while Claude Code works', () => {
    eq(parseStatus(page('operational')), null);
    eq(parseStatus(page('operational', [incident({components: [{name: 'claude.ai'}]})])), null, 'someone else’s problem');
    eq(parseStatus(page('operational', [incident({status: 'monitoring'})])), null, 'fixed and being watched');
    eq(parseStatus(page('operational', [incident({impact: 'none'})])), null);
});

test('names the problem and when it began', () => {
    eq(parseStatus(page('major_outage', [incident()])),
        {title: 'Claude Code is down', detail: 'Elevated errors for multiple models', since: '2026-12-07T07:30:15.950Z'});
    eq(parseStatus(page('operational', [incident()])).title, 'Claude Code is having problems', 'an incident can come before the state');
    eq(parseStatus(page('partial_outage')), {title: 'Claude Code is having problems', detail: '', since: null});
    eq(parseStatus(page('degraded_performance', [incident({status: 'monitoring'})])).detail, 'Elevated errors for multiple models');
});

test('maintenance is its own thing', () => {
    const work = {name: 'Database upgrade', status: 'in_progress', components: [CODE], created_at: '2026-12-01T00:00:00Z', started_at: '2026-12-07T00:00:00Z'};
    eq(parseStatus(page('under_maintenance', [], {scheduled_maintenances: [work]})),
        {title: 'Claude Code is under maintenance', detail: 'Database upgrade', since: '2026-12-07T00:00:00.000Z'});
});

test('anything unexpected is no problem', () => {
    for (const json of [null, {}, [], {components: 'x', incidents: 3}, page('something_new'), page('constructor')])
        eq(parseStatus(json), null, JSON.stringify(json));
});

print(`\n${passes} passed, ${failures} failed`);
if (failures > 0)
    System.exit(1);
