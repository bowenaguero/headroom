// SPDX-License-Identifier: MIT
// Run with: gjs -m tests/activity.test.js

import System from 'system';

import {
    MOTIONS, MOTION_SECONDS, THINKING_WORDS, activityRows, addHooks, describe, folderName, formatElapsed,
    hookCommand, hookEvents, motionFrame, oldestVersion, panelActivity, parseSession, removeHooks, sessionsSummary, stillFrame,
} from '../headroom@bowenaguero.github.io/lib/activity.js';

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

const NOW = 1798197000;
const session = (event, extra = {}) => ({
    id: 'a', event, tool: '', detail: '', cwd: '/home/me/headroom', pid: 9, started: NOW - 72, at: NOW - 5, ...extra,
});
const state = (event, extra) => {
    const {kind, label} = describe(session(event, extra), NOW);
    return [kind, label];
};

test('parseSession reads a session file', () => {
    const s = parseSession('{"v":1,"event":"PreToolUse","tool":"Edit","detail":"","session":"a-1","cwd":"/x/\\"q\\"","log":"/l.jsonl","pid":7,"started":1,"at":2}');
    eq(s, {id: 'a-1', event: 'PreToolUse', tool: 'Edit', detail: '', cwd: '/x/"q"', pid: 7, started: 1, at: 2, log: '/l.jsonl'});
});

test('parseSession rejects anything else', () => {
    for (const text of ['', 'null', '[]', '{', '{"v":2,"event":"Stop","session":"a","at":1}', '{"v":1,"event":"Stop","session":"","at":1}', '{"v":1,"event":"Stop","session":"a"}'])
        eq(parseSession(text), null, text);
});

test('describe names the tool in use', () => {
    const labels = {
        Bash: 'Running command', Edit: 'Editing', Write: 'Writing', Read: 'Reading', Grep: 'Searching',
        WebFetch: 'Browsing web', WebSearch: 'Searching web', Agent: 'Delegating', TodoWrite: 'Planning',
        mcp__thing__do: 'Using tool', constructor: 'Using tool',
    };
    for (const [tool, label] of Object.entries(labels))
        eq(state('PreToolUse', {tool}), ['working', label], tool);
});

test('describe thinks after a prompt and between tools', () => {
    for (const event of ['UserPromptSubmit', 'PostToolUse', 'PostToolUseFailure']) {
        const [kind, label] = state(event);
        eq(kind, 'working');
        eq(THINKING_WORDS.includes(label), true, label);
        eq(state(event), [kind, label], 'keeps its word');
    }
    const words = new Set([...Array(40).keys()].map(i => state('PostToolUse', {at: NOW - i})[1]));
    eq(words.size > 5, true, `only ${words.size} words`);
});

test('describe gives up on thinking that went quiet, but not on a long command', () => {
    eq(state('PostToolUse', {at: NOW - 1000}), ['idle', 'Idle']);
    eq(state('PreToolUse', {tool: 'Bash', at: NOW - 5000}), ['working', 'Running command']);
});

test('describe tells permission from questions', () => {
    eq(state('PermissionRequest', {tool: 'Bash'}), ['attention', 'Needs permission']);
    eq(state('PermissionRequest', {tool: 'AskUserQuestion'}), ['attention', 'Has a question']);
    eq(state('Notification', {tool: 'Bash', detail: 'permission_prompt'}), ['attention', 'Needs permission']);
    eq(state('Notification', {tool: 'AskUserQuestion', detail: 'permission_prompt'}), ['attention', 'Has a question']);
    eq(state('Notification', {tool: 'mcp__x', detail: 'elicitation_dialog'}), ['attention', 'Has a question']);
});

test('describe waits a moment before asking for attention', () => {
    eq(state('PermissionRequest', {tool: 'Edit', at: NOW - 0.4}), ['working', 'Editing']);
});

test('describe covers compacting, stopping and finishing', () => {
    eq(state('PreCompact'), ['working', 'Compacting']);
    eq(state('PostCompact', {detail: 'manual'}), ['idle', 'Idle']);
    eq(state('PostCompact', {detail: 'auto'})[0], 'working');
    eq(state('Stop'), ['done', 'Done']);
    eq(state('Stop', {detail: 'background'}), ['working', 'Delegating']);
    eq(state('StopFailure', {detail: 'rate_limit'}), ['stopped', 'Limit reached']);
    eq(state('StopFailure', {detail: 'server_error'}), ['stopped', 'Stopped']);
    eq(state('Interrupt'), ['idle', 'Idle']);
    eq(state('SessionStart'), ['idle', 'Idle']);
    eq(state('SomethingNew'), ['idle', 'Idle']);
});

test('folderName and formatElapsed', () => {
    eq(folderName('/home/me/site/'), 'site');
    eq(folderName('/'), '/');
    eq(folderName(''), 'Claude Code');
    eq([8, 72, 3840, -3].map(formatElapsed), ['8s', '1m 12s', '1h 04m', '0s']);
});

test('activityRows puts the most urgent first', () => {
    const rows = activityRows([
        session('Stop', {id: 'done', cwd: '/w/site', at: NOW - 240}),
        session('PreToolUse', {id: 'old', cwd: '/w/a', tool: 'Read', at: NOW - 50}),
        session('PreToolUse', {id: 'new', cwd: '/w/b', tool: 'Edit'}),
        session('SessionStart', {id: 'idle', cwd: '/w/c'}),
        session('PermissionRequest', {id: 'ask', cwd: '/w/d', tool: 'Bash', at: NOW - 20}),
    ], NOW);
    eq(rows.map(r => r.id), ['ask', 'new', 'old', 'done', 'idle']);
    eq(rows.map(r => r.time), ['20s', '1m 12s', '1m 12s', '4m ago', '']);
});

test('activityRows tells folders of the same name apart', () => {
    const rows = activityRows([
        session('Stop', {id: '1', cwd: '/work/app'}), session('Stop', {id: '2', cwd: '/tmp/app/'}),
        session('Stop', {id: '3', cwd: '/x/other'}), session('Stop', {id: '4', cwd: '/x/other'}),
    ], NOW);
    eq(rows.map(r => r.name), ['work/app', 'tmp/app', 'other', 'other']);
});

test('sessionsSummary counts sessions, and says when one is waiting', () => {
    const sum = sessions => sessionsSummary(activityRows(sessions, NOW));
    const ask = id => session('PermissionRequest', {id, tool: 'Bash', at: NOW - 20});
    eq(sum([]), {detail: '', text: 'None open', attention: false});
    eq(sum([session('Stop', {id: 'a'}), session('SessionStart', {id: 'b'})]), {detail: '', text: '2 open', attention: false});
    eq(sum([session('Stop', {id: 'a'}), ask('b')]), {detail: 'in headroom', text: 'Needs permission', attention: true});
    eq(sum([session('Stop', {id: 'a'}), session('PreToolUse', {id: 'b', cwd: '/w/site', tool: 'Edit'})]),
        {detail: 'editing in site', text: '2 open', attention: false});
    eq(sum([ask('a'), ask('b')]), {detail: '', text: '2 need you', attention: true});
});

test('panelActivity lets go of what is over or has been seen', () => {
    const pick = (event, extra, seen = 0) => panelActivity(activityRows([session(event, extra)], NOW), NOW, seen)?.label ?? null;
    eq(pick('Stop'), 'Done');
    eq(pick('Stop', {at: NOW - 11}), null);
    eq(pick('Stop', {}, NOW - 1), null);
    eq(pick('StopFailure', {detail: 'rate_limit', at: NOW - 900}), 'Limit reached');
    eq(pick('StopFailure', {}, NOW - 1), null);
    eq(pick('PermissionRequest', {}, NOW - 1), 'Needs permission');
    eq(pick('SessionStart'), null);
    eq(panelActivity([], NOW, 0), null);
});

test('panelActivity looks past a stop that was seen', () => {
    const rows = activityRows([session('StopFailure', {id: 'x'}), session('PreToolUse', {id: 'y', tool: 'Read'})], NOW);
    eq(panelActivity(rows, NOW, 0).label, 'Stopped');
    eq(panelActivity(rows, NOW, NOW).label, 'Reading');
});

test('every animation and mark stays inside its square and loops', () => {
    const inside = strokes => {
        for (const {x1, y1, x2, y2, width, alpha} of strokes) {
            for (const v of [x1, y1, x2, y2])
                eq(v - width / 2 > -0.01 && v + width / 2 < 1.01, true, `${v} ± ${width / 2}`);
            eq(alpha > 0 && alpha <= 1, true);
        }
    };
    const round = strokes => strokes.map(s => Object.values(s).map(v => Math.round(v * 1e6) / 1e6 + 0));
    for (const [motion] of MOTIONS) {
        eq(MOTION_SECONDS[motion] > 0, true);
        for (let i = 0; i < 40; i++)
            inside(motionFrame(motion, i / 40));
        eq(round(motionFrame(motion, 0)), round(motionFrame(motion, 1)), motion);
    }
    for (const kind of ['attention', 'stopped', 'done', 'idle'])
        inside(stillFrame(kind));
});

test('hookEvents only offers what a version knows', () => {
    const base = ['SessionStart', 'SessionEnd', 'UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'Notification', 'PreCompact', 'Stop'];
    eq(hookEvents(null), base);
    eq(hookEvents('2.0.0'), base);
    eq(hookEvents('2.1.100').slice(base.length), ['PermissionRequest', 'PostToolUseFailure', 'PostCompact', 'StopFailure']);
    eq(hookEvents('2.1.358').at(-1), 'Interrupt');
});

test('oldestVersion compares by number and skips escaped text', () => {
    eq(oldestVersion(['{"version":"2.1.100"}', '{"version":"2.1.99"}', '{"text":"\\"version\\":\\"1.0.0\\""}']), '2.1.99');
    eq(oldestVersion(['', 'x']), null);
});

test('hookCommand quotes the path', () => {
    eq(hookCommand('/a b/it\'s/activity.sh', 'Stop'),
        'if [ -r \'/a b/it\'\\\'\'s/activity.sh\' ]; then exec sh \'/a b/it\'\\\'\'s/activity.sh\' Stop; fi');
});

const SCRIPT = '/home/me/.local/share/headroom/activity/activity.sh';
const MINE = {matcher: 'Bash', hooks: [{type: 'command', command: 'my-linter'}]};

test('addHooks keeps everything else, and removeHooks puts it back', () => {
    const before = {model: 'opus', hooks: {PreToolUse: [MINE], Setup: []}, z: 1};
    const copy = JSON.stringify(before);
    const after = addHooks(before, SCRIPT, '2.1.358');
    eq(JSON.stringify(before), copy, 'input changed');
    eq(after.hooks.PreToolUse[0], MINE);
    eq(after.hooks.PreToolUse.length, 2);
    eq(Object.keys(after), ['model', 'hooks', 'z']);
    eq(addHooks(after, SCRIPT, '2.1.358'), after, 'adding twice');
    eq(removeHooks(after), before);
});

test('addHooks drops hooks an older version does not know', () => {
    const after = addHooks(addHooks({}, SCRIPT, '2.1.358'), SCRIPT, '2.1.100');
    eq('Interrupt' in after.hooks, false);
    eq('Stop' in after.hooks, true);
});

test('removeHooks leaves settings without its hooks alone', () => {
    eq(removeHooks({}), {});
    const other = {hooks: {Stop: [{hooks: [{type: 'command', command: '/opt/other/activity.sh'}]}]}};
    eq(removeHooks(other), other);
    eq(removeHooks(addHooks({}, SCRIPT, null)), {});
    // Someone moved another hook into the same group.
    const mixed = {hooks: {Stop: [{hooks: [{type: 'command', command: 'beep'}, {type: 'command', command: hookCommand(SCRIPT, 'Stop')}]}]}};
    eq(removeHooks(mixed), {hooks: {Stop: [{hooks: [{type: 'command', command: 'beep'}]}]}});
});

test('settings in an unknown form are refused', () => {
    for (const bad of [[], null, 'x', {hooks: []}, {hooks: {Stop: {}}}]) {
        let threw = false;
        try {
            addHooks(bad, SCRIPT, null);
        } catch {
            threw = true;
        }
        eq(threw, true, JSON.stringify(bad));
    }
});

print(`\n${passes} passed, ${failures} failed`);
if (failures > 0)
    System.exit(1);
