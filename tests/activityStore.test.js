// SPDX-License-Identifier: MIT
// Run with: gjs -m tests/activityStore.test.js
//
// Runs the real hook script with events like the ones Claude Code sends, and
// turns the hooks on and off in a made-up Claude Code folder.

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import System from 'system';

import {hookCommand} from '../headroom@bowenaguero.github.io/lib/activity.js';
import {ActivityStore} from '../headroom@bowenaguero.github.io/lib/activityStore.js';

let failures = 0;
let passes = 0;

async function test(name, fn) {
    try {
        await fn();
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

const root = Gio.File.new_for_uri(import.meta.url).get_parent().get_parent();
const source = root.resolve_relative_path('headroom@bowenaguero.github.io/hooks/activity.sh');
const temp = GLib.dir_make_tmp('headroom-XXXXXX');
// A space and a quote, since both can be in a home folder's name.
const path = `${temp}/it's here/headroom/activity`;
const claude = `${temp}/claude`;
const settingsPath = `${claude}/settings.json`;
const script = `${path}/activity.sh`;
GLib.mkdir_with_parents(claude, 0o755);

const read = p => new TextDecoder().decode(GLib.file_get_contents(p)[1]);
const exists = p => GLib.file_test(p, GLib.FileTest.EXISTS);

/** Runs a hook the way Claude Code does, and returns what it left behind. */
function fire(event, extra = {}, id = 's-1') {
    const input = JSON.stringify({
        session_id: id, transcript_path: '/t.jsonl', cwd: '/home/me/my "app"', prompt_id: 'p', hook_event_name: event, ...extra,
    });
    // From a file: a hook that ends without reading would break a pipe.
    GLib.file_set_contents(`${temp}/input.json`, input);
    const launcher = new Gio.SubprocessLauncher({flags: Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE});
    launcher.set_stdin_file_path(`${temp}/input.json`);
    const proc = launcher.spawnv(['sh', '-c', hookCommand(script, event)]);
    const [, out, err] = proc.communicate_utf8(null, null);
    eq([proc.get_exit_status(), out, err], [0, '', ''], `${event} output`);
    const file = `${path}/sessions/${id}.json`;
    return exists(file) ? JSON.parse(read(file)) : null;
}

const store = new ActivityStore(source, path);

await test('a missing script does nothing', () => {
    eq(fire('Stop'), null);
});

await test('install adds the hooks and keeps a backup', async () => {
    const before = '{"model": "opus", "hooks": {"Stop": [{"hooks": [{"type": "command", "command": "beep"}]}]}}';
    GLib.file_set_contents(settingsPath, before);
    await store.install(claude);
    const after = JSON.parse(read(settingsPath));
    eq(after.model, 'opus');
    eq(after.hooks.Stop.length, 2);
    eq('Interrupt' in after.hooks, false, 'no version known');
    eq(read(`${settingsPath}.headroom-backup`), before);
});

await test('install goes by the oldest version in the recent logs', async () => {
    GLib.mkdir_with_parents(`${claude}/projects/-x`, 0o755);
    GLib.file_set_contents(`${claude}/projects/-x/1.jsonl`, '{"type":"mode"}\n{"type":"user","version":"2.1.358"}\n');
    await store.install(claude);
    eq('Interrupt' in JSON.parse(read(settingsPath)).hooks, true);
    GLib.file_set_contents(`${claude}/projects/-x/2.jsonl`, '{"type":"user","version":"2.1.90"}\n');
    await store.install(claude);
    const {hooks} = JSON.parse(read(settingsPath));
    eq(['Interrupt' in hooks, 'StopFailure' in hooks, hooks.Stop.length], [false, true, 2]);
});

await test('the script follows a turn', () => {
    let s = fire('SessionStart', {source: 'startup'});
    eq([s.event, s.started, s.cwd, s.log], ['SessionStart', 0, '/home/me/my "app"', '/t.jsonl']);
    s = fire('UserPromptSubmit', {prompt: 'secret "session_id":"other"'});
    const {started} = s;
    eq(started > 1e9 && s.at === started, true);
    s = fire('PreToolUse', {tool_name: 'Edit', tool_input: {tool_name: 'Fake', file_path: '/secret'}});
    eq([s.tool, s.started], ['Edit', started]);
    eq(read(`${path}/sessions/s-1.json`).includes('secret'), false);
    s = fire('SessionStart', {source: 'compact'});
    eq(s.event, 'PreToolUse', 'a restart after compacting is not a new session');
    eq(fire('StopFailure', {error: 'rate_limit'}).detail, 'rate_limit');
    eq(fire('SessionEnd', {reason: 'other'}), null);
});

await test('the script remembers what a notification is about', () => {
    fire('PermissionRequest', {tool_name: 'AskUserQuestion', tool_input: {}});
    const s = fire('Notification', {message: 'Claude needs your permission', notification_type: 'permission_prompt'});
    eq([s.event, s.tool, s.detail], ['Notification', 'AskUserQuestion', 'permission_prompt']);
    eq(fire('Notification', {message: 'x', notification_type: 'idle_prompt'}).detail, 'permission_prompt');
});

await test('the script sees subagents at work, but not a dev server', () => {
    const stop = background_tasks => fire('Stop', {last_assistant_message: 'x'.repeat(20000), background_tasks}).detail;
    eq(stop([{id: '1', type: 'shell', status: 'running', description: 'npm start'}]), '');
    eq(stop([{id: '1', type: 'shell'}, {id: '2', type: 'subagent'}]), 'background');
    eq(stop([]), '');
});

await test('the script copes with large and broken input', () => {
    eq(fire('PostToolUse', {tool_name: 'Read', tool_response: 'é'.repeat(1000000)}).tool, 'Read');
    eq(fire('PreToolUse', {tool_name: 'a b"c'}).tool, '');
    eq(fire('Stop', {}, '../../evil'), null);
    eq(exists(`${temp}/evil.json`), false);
});

await test('load drops sessions whose process is gone', async () => {
    const write = (id, pid) => GLib.file_set_contents(`${path}/sessions/${id}.json`,
        `{"v":1,"event":"Stop","tool":"","detail":"","session":"${id}","cwd":"/x","pid":${pid},"started":1,"at":2}\n`);
    fire('SessionEnd');
    write('live', new Gio.Credentials().get_unix_pid());
    write('gone', 2 ** 22 + 5);
    GLib.file_set_contents(`${path}/sessions/bad.json`, 'nope');
    eq((await store.load()).map(s => s.id), ['live']);
});

await test('load adds the context from the end of a log', async () => {
    const log = `${temp}/log.jsonl`;
    const reply = (id, tokens) => `${JSON.stringify({
        type: 'assistant', timestamp: '2026-12-25T17:00:00Z', isSidechain: false,
        message: {id, model: 'claude-opus-5-6', usage: {input_tokens: 0, output_tokens: 5, cache_read_input_tokens: tokens,
            cache_creation_input_tokens: 0, cache_creation: {ephemeral_1h_input_tokens: 0, ephemeral_5m_input_tokens: 0}}},
    })}\n`;
    // Far enough back that the first, shorter read misses it.
    GLib.file_set_contents(log, `${reply('a', 1000)}${JSON.stringify({type: 'user', x: 'x'.repeat(400000)})}\n`);
    const pid = new Gio.Credentials().get_unix_pid();
    GLib.file_set_contents(`${path}/sessions/live.json`,
        `{"v":1,"event":"Stop","tool":"","detail":"","session":"live","cwd":"/x","log":"${log}","pid":${pid},"started":1,"at":2}\n`);
    eq((await store.load())[0].context, {tokens: 1000, expiresAt: null, ttl: 0});
    GLib.file_set_contents(log, read(log) + reply('b', 2000));
    const [live] = await store.load();
    eq(live.context.tokens, 2000);
    eq([store.processes(live)[0] === pid, store.processes(live).length > 1], [true, true]);
});

await test('watch reports a change', async () => {
    const changed = new Promise((resolve, reject) => {
        store.watch(resolve);
        GLib.timeout_add(GLib.PRIORITY_DEFAULT, 3000, () => reject(new Error('nothing reported')));
    });
    fire('UserPromptSubmit');
    await changed;
    store.unwatch();
});

await test('uninstall takes only its own hooks out, through a link', async () => {
    Gio.File.new_for_path(settingsPath).move(Gio.File.new_for_path(`${temp}/dotfiles.json`), Gio.FileCopyFlags.NONE, null, null);
    Gio.File.new_for_path(settingsPath).make_symbolic_link(`${temp}/dotfiles.json`, null);
    await store.uninstall(claude);
    eq(JSON.parse(read(`${temp}/dotfiles.json`)), {model: 'opus', hooks: {Stop: [{hooks: [{type: 'command', command: 'beep'}]}]}});
    eq(GLib.file_test(settingsPath, GLib.FileTest.IS_SYMLINK), true);
    eq(await store.load(), []);
});

await test('settings that are not JSON are left alone', async () => {
    GLib.file_set_contents(`${temp}/dotfiles.json`, '{oops');
    let message = '';
    await store.install(claude).catch(e => {
        message = e.message;
    });
    eq(message.includes('left it alone'), true, message);
    eq(read(settingsPath), '{oops');
});

await test('a missing Claude Code folder is an error, and none is made', async () => {
    let failed = false;
    await store.install(`${temp}/none`).catch(() => {
        failed = true;
    });
    eq([failed, exists(`${temp}/none`)], [true, false]);
});

store.destroy();
GLib.spawn_command_line_sync(`rm -rf ${temp}`);
print(`\n${passes} passed, ${failures} failed`);
if (failures > 0)
    System.exit(1);
