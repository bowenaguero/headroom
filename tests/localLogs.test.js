// SPDX-License-Identifier: MIT
// Exercises LocalLogScanner against log files in a temporary folder.
// Run with: gjs -m tests/localLogs.test.js

import GLib from 'gi://GLib';
import System from 'system';

import {LocalLogScanner} from '../headroom@bowenaguero.github.io/lib/localLogs.js';

let failures = 0;
let passes = 0;

async function test(name, fn) {
    try {
        await fn();
        passes++;
        print(`ok - ${name}`);
    } catch (e) {
        failures++;
        print(`not ok - ${name}\n  ${e.message}\n${e.stack ?? ''}`);
    }
}

function eq(actual, expected, msg = '') {
    const a = JSON.stringify(actual);
    const b = JSON.stringify(expected);
    if (a !== b)
        throw new Error(`${msg} expected ${b}, got ${a}`);
}

const root = GLib.dir_make_tmp('headroom-logs-XXXXXX');
const projects = GLib.build_filenamev([root, 'projects']);
const now = Date.now();

function reply(id, output, cwd = '/home/me/code/alpha') {
    return `${JSON.stringify({
        type: 'assistant',
        cwd,
        requestId: `req_${id}`,
        timestamp: new Date(now - 60000).toISOString(),
        message: {id: `msg_${id}`, model: 'claude-sonnet-4-5', usage: {input_tokens: 0, output_tokens: output}},
    })}\n`;
}

function append(rel, text) {
    const path = GLib.build_filenamev([projects, rel]);
    GLib.mkdir_with_parents(GLib.path_get_dirname(path), 0o755);
    let old = '';
    if (GLib.file_test(path, GLib.FileTest.EXISTS))
        old = new TextDecoder().decode(GLib.file_get_contents(path)[1]);
    GLib.file_set_contents(path, old + text);
}

function write(rel, text) {
    GLib.file_set_contents(GLib.build_filenamev([projects, rel]), text);
}

const scanner = new LocalLogScanner(() => [projects, GLib.build_filenamev([root, 'missing', 'projects'])]);
const tokens = () => scanner.ledger.summarize(0).tokens;

await test('a missing folder reads as no usage', async () => {
    const s = new LocalLogScanner(() => [GLib.build_filenamev([root, 'nope'])]);
    await s.scan(0);
    eq(s.ledger.size, 0);
});

await test('reads session and subagent logs, skipping bad lines', async () => {
    append('-home-me-code-alpha/s1.jsonl', `${reply(1, 100)}garbage\n{"type":"user"}\n${reply(2, 10)}`);
    append('-home-me-code-alpha/s1/subagents/agent-1.jsonl', reply(3, 1));
    append('-home-me-code-beta/notes.txt', reply(9, 1000));
    await scanner.scan(0);
    eq(tokens(), 111);
    eq(scanner.ledger.summarize(0).projects.map(p => p.label), ['alpha']);
});

await test('picks up only what was appended, and waits for whole lines', async () => {
    const line = reply(4, 1000);
    append('-home-me-code-alpha/s1.jsonl', line.slice(0, 40));
    await scanner.scan(0);
    eq(tokens(), 111, 'partial line');
    append('-home-me-code-alpha/s1.jsonl', line.slice(40) + reply(1, 100));
    await scanner.scan(0);
    eq(tokens(), 1111, 'after the line completes; the repeated reply is not counted twice');
});

await test('rereads a file that was rewritten shorter', async () => {
    write('-home-me-code-alpha/s1.jsonl', reply(5, 7));
    await scanner.scan(0);
    eq(tokens(), 1118);
});

await test('skips files and events older than the range', async () => {
    const s = new LocalLogScanner(() => [projects]);
    await s.scan(now + 3600e3);
    eq(s.ledger.size, 0);
});

await test('overlapping scans share one pass', async () => {
    const a = scanner.scan(0);
    const b = scanner.scan(0);
    eq(a === b, true);
    await a;
});

GLib.spawn_command_line_sync(`rm -rf ${GLib.shell_quote(root)}`);
scanner.destroy();

print(`\n${passes} passed, ${failures} failed`);
if (failures)
    System.exit(1);
