// SPDX-License-Identifier: MIT
// Run with: gjs -m tests/context.test.js

import System from 'system';

import {contextNote, readContext} from '../headroom@bowenaguero.github.io/lib/context.js';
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

const T = Date.parse('2026-12-25T17:00:00Z') / 1000;
const reply = ({read = 0, w5 = 0, w1 = 0, input = 0, at = T, side = false}) => JSON.stringify({
    type: 'assistant', isSidechain: side, timestamp: new Date(at * 1000).toISOString(),
    message: {id: `m${at}`, model: 'claude-opus-5-6', usage: {
        input_tokens: input, output_tokens: 900, cache_read_input_tokens: read, cache_creation_input_tokens: w5 + w1,
        cache_creation: {ephemeral_5m_input_tokens: w5, ephemeral_1h_input_tokens: w1},
    }},
});

test('readContext adds up what the last reply was sent', () => {
    const text = [reply({w1: 500, at: T - 60}), reply({input: 2, read: 148000, w1: 1998}), '{"type":"user"}', ''].join('\n');
    eq(readContext(text), {tokens: 150000, expiresAt: T + 3600, ttl: 3600});
    eq(readContext(reply({w5: 100})), {tokens: 100, expiresAt: T + 300, ttl: 300});
});

test('readContext looks back for how long the cache lasts', () => {
    const text = [reply({w1: 500, at: T - 60}), reply({read: 500})].join('\n');
    eq(readContext(text), {tokens: 500, expiresAt: T + 3600, ttl: 3600}, 'reading keeps it for as long again');
    eq(readContext(reply({read: 500})), {tokens: 500, expiresAt: null, ttl: 0});
    eq(readContext([reply({w1: 500, at: T - 60}), reply({input: 40})].join('\n')), {tokens: 40, expiresAt: null, ttl: 0}, 'not cached');
});

test('readContext skips subagents and cut-off lines', () => {
    const text = [reply({w1: 500}).slice(40), reply({w1: 700}), reply({w5: 9, side: true})].join('\n');
    eq(readContext(text), {tokens: 700, expiresAt: T + 3600, ttl: 3600});
    eq(readContext(''), null);
});

test('readContext knows nothing right after compacting', () => {
    const boundary = '{"type":"system","subtype":"compact_boundary"}';
    eq(readContext([reply({w1: 700}), boundary].join('\n')), null);
    eq(readContext([reply({w1: 700}), boundary, reply({w1: 30})].join('\n')).tokens, 30);
    eq(readContext([reply({w1: 700}), '{"type":"user","text":"\\"compact_boundary\\""}'].join('\n')).tokens, 700);
});

test('contextNote counts the cache down once Claude stops', () => {
    const note = (left, kind = 'done', ttl = 3600) => {
        const {text, cache, warn} = contextNote({tokens: 148200, expiresAt: T + left, ttl}, kind, T);
        return [text, cache, warn];
    };
    eq(note(3599), ['148K context', 'cache lasts 59m', false]);
    eq(note(299), ['148K context', 'cache expires in 4m', true]);
    eq(note(20, 'attention'), ['148K context', 'cache expires in under 1m', true]);
    eq(note(299, 'done', 300), ['148K context', 'cache lasts 4m', false]);
    eq(note(59, 'done', 300)[2], true);
    eq(note(0), ['148K context', 'cache expired', false]);
    eq(note(20, 'working'), ['148K context', '', false]);
    eq(contextNote({tokens: 10, expiresAt: null}, 'done', T).cache, '');
    eq(contextNote(null, 'done', T).text, '');
});

print(`\n${passes} passed, ${failures} failed`);
if (failures > 0)
    System.exit(1);
