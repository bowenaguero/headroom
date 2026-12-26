// SPDX-License-Identifier: MIT
// Run with: gjs -m tests/localUsage.test.js

import System from 'system';

import {
    UsageLedger, completeLines, encodeProjectPath, eventCost, formatCost, formatTokens,
    modelInfo, parseLine, pricesFor, projectName, rangeStart,
} from '../headroom@bowenaguero.github.io/lib/localUsage.js';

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

function near(actual, expected, tolerance = 1e-9) {
    if (actual === null || Math.abs(actual - expected) > tolerance)
        throw new Error(`expected ~${expected}, got ${actual}`);
}

/** A log line for an assistant reply, shaped like Claude Code writes them. */
function line({id = 'msg_1', req = 'req_1', model = 'claude-sonnet-4-5-20250929', t = '2026-12-20T10:00:00.000Z',
    cwd = '/home/me/code/headroom', usage = {}, type = 'assistant'} = {}) {
    return JSON.stringify({
        parentUuid: null,
        cwd,
        sessionId: 'abc',
        type,
        message: {
            id,
            type: 'message',
            role: 'assistant',
            model,
            content: [{type: 'text', text: 'secret reply text'}],
            usage: {input_tokens: 10, output_tokens: 100, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, ...usage},
        },
        requestId: req,
        timestamp: t,
    });
}

test('modelInfo reads current and older model ids', () => {
    eq(modelInfo('claude-opus-4-5-20251101').label, 'Opus 4.5');
    eq(modelInfo('claude-opus-4-20250514').label, 'Opus 4');
    eq(modelInfo('claude-sonnet-5-5').label, 'Sonnet 5.5');
    eq(modelInfo('claude-3-5-haiku-20241022').label, 'Haiku 3.5');
    eq(modelInfo('claude-3-haiku-20240307').label, 'Haiku 3');
    eq(modelInfo('us.anthropic.claude-sonnet-4-6').label, 'Sonnet 4.6');
    eq(modelInfo('claude-opus-4-5@20251101').key, 'opus-4.5');
    eq(modelInfo('claude-fable-5-2').label, 'Fable 5.2');
    eq(modelInfo('some-other-model').family, null);
});

test('pricesFor picks the price of the model generation', () => {
    eq(pricesFor('claude-opus-4-1-20250805').input, 15);
    eq(pricesFor('claude-opus-4-5-20251101').input, 5);
    eq(pricesFor('claude-opus-4-8').input, 5);
    eq(pricesFor('claude-opus-5-5').input, 4);
    eq(pricesFor('claude-sonnet-4-5').output, 15);
    eq(pricesFor('claude-sonnet-5').output, 10);
    eq(pricesFor('claude-haiku-4-5').input, 1);
    eq(pricesFor('claude-3-5-haiku').input, 0.8);
    eq(pricesFor('claude-mythos-5-2').input, 8);
    eq(pricesFor('gpt-4'), null);
});

test('eventCost prices input, output and both cache kinds', () => {
    const e = {model: 'claude-sonnet-4-5', input: 1e6, output: 1e6, cacheWrite5m: 1e6, cacheWrite1h: 1e6, cacheRead: 1e6};
    // 3 + 15 + 3.75 + 6 + 0.3
    near(eventCost(e), 28.05);
    // Opus 5.5 lists its own cache read price.
    near(eventCost({...e, model: 'claude-opus-5-5', output: 0, cacheWrite5m: 0, cacheWrite1h: 0}), 4.2);
    eq(eventCost({...e, model: 'mystery'}), null);
});

test('eventCost uses the long-prompt price where a model has one', () => {
    const short = {model: 'claude-haiku-5-5', input: 50000, output: 1e6, cacheWrite5m: 0, cacheWrite1h: 0, cacheRead: 0};
    near(eventCost(short), 0.005 + 0.5);
    near(eventCost({...short, cacheRead: 100000}), (50000 * 0.5 + 1e6 * 2.5 + 100000 * 0.05) / 1e6);
});

test('parseLine reads an assistant reply and keeps no content', () => {
    const e = parseLine(line({usage: {cache_creation_input_tokens: 300, cache_read_input_tokens: 4000}}));
    eq(e.key, 'msg_1:req_1');
    eq(e.t, Date.parse('2026-12-20T10:00:00.000Z'));
    eq(e.model, 'claude-sonnet-4-5-20250929');
    eq([e.input, e.output, e.cacheWrite5m, e.cacheWrite1h, e.cacheRead], [10, 100, 300, 0, 4000]);
    eq(JSON.stringify(e).includes('secret'), false);
});

test('parseLine splits cache writes by lifetime when the log does', () => {
    const e = parseLine(line({
        usage: {
            cache_creation_input_tokens: 1000,
            cache_creation: {ephemeral_5m_input_tokens: 200, ephemeral_1h_input_tokens: 800},
        },
    }));
    eq([e.cacheWrite5m, e.cacheWrite1h], [200, 800]);
});

test('parseLine ignores everything that is not a priced reply', () => {
    eq(parseLine(''), null);
    eq(parseLine('{"type":"assistant","usage"'), null, 'truncated');
    eq(parseLine('not json "usage" "assistant"'), null);
    eq(parseLine(line({type: 'user'})), null, 'user line');
    eq(parseLine(line({model: '<synthetic>'})), null, 'synthetic');
    eq(parseLine(line({t: 'yesterday'})), null, 'bad time');
    eq(parseLine(line({usage: {input_tokens: 0, output_tokens: 0}})), null, 'no tokens');
    eq(parseLine('{"type":"summary","summary":"usage of the assistant"}'), null);
    eq(parseLine('null'), null);
});

test('completeLines leaves a partly written line for later', () => {
    const bytes = new TextEncoder().encode('{"a":1}\n{"b":2}\n{"c":');
    const {lines, consumed} = completeLines(bytes);
    eq(lines, ['{"a":1}', '{"b":2}']);
    eq(consumed, 16);
    eq(completeLines(new TextEncoder().encode('{"c":')).consumed, 0);
});

test('completeLines keeps multi-byte characters whole', () => {
    const bytes = new TextEncoder().encode('{"name":"café"}\n');
    eq(completeLines(bytes).lines, ['{"name":"café"}']);
});

test('projectName uses the end of the working directory', () => {
    eq(encodeProjectPath('/home/me/code/my.app'), '-home-me-code-my-app');
    eq(projectName('-home-me-code-my-app', '/home/me/code/my.app'), 'my.app');
    // A subdirectory of the project does not name it.
    eq(projectName('-home-me-code-app', '/home/me/code/app/src'), 'app');
    eq(projectName('-home-me-code-app', null), 'app');
});

test('UsageLedger counts each reply once', () => {
    const ledger = new UsageLedger();
    const folder = '-home-me-code-headroom';
    // Claude Code logs one line per content block, all with the same usage;
    // the last can carry the final output count.
    ledger.add(folder, parseLine(line({usage: {output_tokens: 5}})));
    ledger.add(folder, parseLine(line({usage: {output_tokens: 100}})));
    ledger.add(folder, parseLine(line({usage: {output_tokens: 100}})));
    ledger.add(folder, parseLine(line({id: 'msg_2', req: 'req_2'})));
    const s = ledger.summarize(0);
    eq(s.requests, 2);
    eq(s.tokens, 220);
    eq(ledger.size, 2);
});

test('UsageLedger.summarize groups by project and model, most tokens first', () => {
    const ledger = new UsageLedger();
    const a = '-home-me-code-alpha';
    const b = '-home-me-code-beta';
    ledger.add(a, parseLine(line({id: '1', cwd: '/home/me/code/alpha', model: 'claude-opus-4-5', usage: {output_tokens: 1e6}})));
    ledger.add(b, parseLine(line({id: '2', cwd: '/home/me/code/beta', model: 'claude-haiku-4-5', usage: {output_tokens: 1e6}})));
    ledger.add(b, parseLine(line({id: '3', cwd: '/home/me/code/beta', model: 'claude-haiku-4-5', usage: {output_tokens: 1e6}})));
    ledger.add(b, parseLine(line({id: '4', cwd: '/home/me/code/beta', model: 'new-model'})));
    const s = ledger.summarize(0);
    eq(s.projects.map(p => p.label), ['beta', 'alpha']);
    eq(s.models.map(m => m.label), ['Haiku 4.5', 'Opus 4.5', 'new-model']);
    near(s.projects[1].cost, 25 + 10 * 5 / 1e6);
    eq(s.projects[0].requests, 3);
    eq(s.unpriced, 1);
});

test('UsageLedger.summarize and prune respect time bounds', () => {
    const ledger = new UsageLedger();
    ledger.add('p', parseLine(line({id: 'old', t: '2026-12-10T10:00:00Z'})));
    ledger.add('p', parseLine(line({id: 'new', t: '2026-12-20T10:00:00Z'})));
    const cutoff = Date.parse('2026-12-15T00:00:00Z');
    eq(ledger.summarize(cutoff).requests, 1);
    eq(ledger.summarize(0, cutoff).requests, 1);
    ledger.prune(cutoff);
    eq(ledger.size, 1);
    ledger.clear();
    eq(ledger.summarize(0).requests, 0);
});

test('rangeStart is local midnight, today or six days back', () => {
    const now = new Date(2026, 11, 20, 15, 30);
    eq(rangeStart('today', now), new Date(2026, 11, 20).getTime());
    eq(rangeStart('week', now), new Date(2026, 11, 14).getTime());
});

test('formatTokens and formatCost stay short', () => {
    eq(formatTokens(950), '950');
    eq(formatTokens(12345), '12.3K');
    eq(formatTokens(4500000), '4.5M');
    eq(formatTokens(123456789), '123M');
    eq(formatTokens(1.2e9), '1.2B');
    eq(formatCost(0), '$0.00');
    eq(formatCost(0.004), '<$0.01');
    eq(formatCost(12.3), '$12.30');
    eq(formatCost(1204.4), '$1,204');
});

print(`\n${passes} passed, ${failures} failed`);
if (failures)
    System.exit(1);
