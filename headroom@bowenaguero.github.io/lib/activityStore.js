// SPDX-License-Identifier: MIT
//
// Watches the session files that hooks/activity.sh writes, and turns the
// hooks in Claude Code's settings on and off. Everything is on this computer:
// ~/.local/share/headroom/activity holds the script and the session files.

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {addHooks, oldestVersion, parseSession, removeHooks} from './activity.js';
import {readContext} from './context.js';
import {parentPid, processChain} from './windows.js';

const SETTLE_MS = 60;
const MAX_FILE_BYTES = 16 * 1024;
// Versions of Claude Code are looked up in the logs of the last week.
const VERSION_DAYS = 7;
const VERSION_FILES = 20;
const VERSION_BYTES = 64 * 1024;
// How much of the end of a session's log to read for its last reply. Large
// tool results can push it further back, so a miss tries once more.
const TAIL_BYTES = [256 * 1024, 4 * 1024 * 1024];

const decode = bytes => new TextDecoder().decode(bytes);
const isError = (e, code) => Boolean(e?.matches?.(Gio.IOErrorEnum, code));

/** Wraps a Gio *_async and *_finish pair in a promise. */
function call(object, name, ...args) {
    const finish = `${name.replace('_contents_bytes', '_contents')}_finish`;
    return new Promise((resolve, reject) => {
        object[`${name}_async`](...args, (o, res) => {
            try {
                resolve(o[finish](res));
            } catch (e) {
                reject(e);
            }
        });
    });
}

async function listFiles(dir, attributes, cancellable) {
    const files = [];
    const en = await call(dir, 'enumerate_children', attributes, Gio.FileQueryInfoFlags.NONE, GLib.PRIORITY_DEFAULT, cancellable);
    for (;;) {
        const infos = await call(en, 'next_files', 64, GLib.PRIORITY_DEFAULT, cancellable);
        if (!infos.length)
            break;
        files.push(...infos);
    }
    en.close_async(GLib.PRIORITY_LOW, null, null);
    return files;
}

/** The Claude Code folder whose settings to change. */
export function claudeFolder(configured) {
    const home = GLib.get_home_dir();
    const dir = configured.trim();
    if (dir)
        return dir.startsWith('~/') ? GLib.build_filenamev([home, dir.slice(2)]) : dir;
    const env = (GLib.getenv('CLAUDE_CONFIG_DIR') ?? '').split(',')[0].trim();
    return env || GLib.build_filenamev([home, '.claude']);
}

export class ActivityStore {
    /**
     * @param {Gio.File} source the script in the extension's folder
     * @param {string} [path] folder for the installed script and session files
     */
    constructor(source, path = GLib.build_filenamev([GLib.get_user_data_dir(), 'headroom', 'activity'])) {
        this._source = source;
        this._script = Gio.File.new_for_path(GLib.build_filenamev([path, 'activity.sh']));
        this._dir = Gio.File.new_for_path(GLib.build_filenamev([path, 'sessions']));
        this._cancellable = new Gio.Cancellable();
        this._monitor = null;
        this._settleId = 0;
        this._queue = Promise.resolve();
        // What was read from each session's log, and its parent processes.
        this._contexts = new Map();
        this._chains = new Map();
    }

    /**
     * Starts watching, and calls `onChange` whenever a session file changes.
     *
     * @param {function(): void} onChange called at most every few milliseconds
     */
    watch(onChange) {
        if (this._monitor)
            return;
        GLib.mkdir_with_parents(this._dir.get_path(), 0o700);
        this._monitor = this._dir.monitor_directory(Gio.FileMonitorFlags.WATCH_MOVES, null);
        this._monitor.connect('changed', () => {
            if (this._settleId)
                return;
            this._settleId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, SETTLE_MS, () => {
                this._settleId = 0;
                onChange();
                return GLib.SOURCE_REMOVE;
            });
        });
    }

    unwatch() {
        this._monitor?.cancel();
        this._monitor = null;
        if (this._settleId)
            GLib.source_remove(this._settleId);
        this._settleId = 0;
    }

    /**
     * Reads the open sessions, and deletes the files of those whose Claude
     * Code process is gone. Each session gets a `context` from readContext.
     *
     * @returns {Promise<object[]>}
     */
    async load() {
        let infos;
        try {
            infos = await listFiles(this._dir, 'standard::name,standard::size', this._cancellable);
        } catch (e) {
            if (isError(e, Gio.IOErrorEnum.NOT_FOUND))
                return [];
            throw e;
        }
        const sessions = await Promise.all(infos.map(async info => {
            const name = info.get_name();
            if (name.startsWith('.') || !name.endsWith('.json') || info.get_size() > MAX_FILE_BYTES)
                return null;
            const file = this._dir.get_child(name);
            try {
                const [, bytes] = await call(file, 'load_contents', this._cancellable);
                const session = parseSession(decode(bytes));
                if (session && !this.isRunning(session)) {
                    file.delete_async(GLib.PRIORITY_LOW, null, null);
                    return null;
                }
                return session;
            } catch (e) {
                if (isError(e, Gio.IOErrorEnum.CANCELLED))
                    throw e;
                return null; // The session ended while it was being read.
            }
        }));
        const open = sessions.filter(Boolean);
        await Promise.all(open.map(async session => {
            session.context = await this._context(session);
        }));
        for (const [map, key] of [[this._contexts, 'log'], [this._chains, 'pid']]) {
            const used = new Set(open.map(s => s[key]));
            for (const k of map.keys()) {
                if (!used.has(k))
                    map.delete(k);
            }
        }
        return open;
    }

    /** Reads the end of a session's log, unless it is as it was last time. */
    async _context({log}) {
        if (!log.startsWith('/') || !log.endsWith('.jsonl'))
            return null;
        const file = Gio.File.new_for_path(log);
        try {
            const info = await call(file, 'query_info', 'standard::size', Gio.FileQueryInfoFlags.NONE, GLib.PRIORITY_LOW, this._cancellable);
            const size = info.get_size();
            const known = this._contexts.get(log);
            if (known?.size === size)
                return known.context;
            let context = null;
            for (const length of TAIL_BYTES) {
                context = readContext(await this._tail(file, size, length));
                if (context || length >= size)
                    break;
            }
            this._contexts.set(log, {size, context});
            return context;
        } catch (e) {
            if (isError(e, Gio.IOErrorEnum.CANCELLED))
                throw e;
            return null; // No log yet, or it is gone.
        }
    }

    async _tail(file, size, length) {
        const stream = await call(file, 'read', GLib.PRIORITY_LOW, this._cancellable);
        try {
            stream.seek(Math.max(0, size - length), GLib.SeekType.SET, this._cancellable);
            const bytes = await call(stream, 'read_bytes', length, GLib.PRIORITY_LOW, this._cancellable);
            return decode(bytes.toArray());
        } finally {
            stream.close_async(GLib.PRIORITY_LOW, null, null);
        }
    }

    /**
     * A session's process and its parents, nearest first. /proc is in memory,
     * so reading it here doesn't wait on a disk.
     *
     * @param {object} session from load
     * @returns {number[]}
     */
    processes({pid}) {
        if (!this._chains.has(pid)) {
            this._chains.set(pid, processChain(pid, p => {
                try {
                    return parentPid(decode(GLib.file_get_contents(`/proc/${p}/stat`)[1]));
                } catch {
                    return 0;
                }
            }));
        }
        return this._chains.get(pid);
    }

    /** Whether a session's Claude Code process still exists. */
    isRunning(session) {
        return session.pid > 1 && GLib.file_test(`/proc/${session.pid}`, GLib.FileTest.EXISTS);
    }

    /**
     * Installs the script and adds the hooks to a Claude Code folder.
     *
     * @param {string} folder from claudeFolder
     * @returns {Promise<void>}
     */
    install(folder) {
        return this._enqueue(async () => {
            if (!GLib.file_test(folder, GLib.FileTest.IS_DIR))
                throw new Error(`There’s no Claude Code folder at ${folder}`);
            GLib.mkdir_with_parents(this._dir.get_path(), 0o700);
            const [, script] = await call(this._source, 'load_contents', this._cancellable);
            await this._replace(this._script, script, null);
            const version = await this._version(folder);
            await this._edit(folder, s => addHooks(s, this._script.get_path(), version));
        });
    }

    /**
     * Takes the hooks out again, and forgets the sessions.
     *
     * @param {string} folder folder they were added to
     * @returns {Promise<void>}
     */
    uninstall(folder) {
        return this._enqueue(async () => {
            await this._edit(folder, removeHooks);
            for (const s of await this.load())
                this._dir.get_child(`${s.id}.json`).delete_async(GLib.PRIORITY_LOW, null, null);
        });
    }

    destroy() {
        this.unwatch();
        this._cancellable.cancel();
    }

    /** Runs changes one after another, so they never overlap. */
    _enqueue(work) {
        const run = this._queue.then(work);
        this._queue = run.catch(() => {});
        return run;
    }

    _replace(file, bytes, etag) {
        // Without REPLACE_DESTINATION, a settings.json that links to a file
        // elsewhere stays a link.
        return call(file, 'replace_contents_bytes', new GLib.Bytes(bytes), etag, false,
            Gio.FileCreateFlags.NONE, this._cancellable);
    }

    /** Changes settings.json, keeping a copy of how it was. */
    async _edit(folder, change) {
        const file = Gio.File.new_for_path(GLib.build_filenamev([folder, 'settings.json']));
        let bytes = null;
        let etag = null;
        try {
            [, bytes, etag] = await call(file, 'load_contents', this._cancellable);
        } catch (e) {
            if (!isError(e, Gio.IOErrorEnum.NOT_FOUND))
                throw e;
        }
        const text = bytes ? decode(bytes) : '';
        let settings;
        try {
            settings = text.trim() ? JSON.parse(text) : {};
        } catch {
            throw new Error('Claude Code’s settings.json isn’t valid JSON, so Headroom left it alone');
        }
        const before = JSON.stringify(settings);
        const next = change(settings);
        if (JSON.stringify(next) === before)
            return;
        if (bytes)
            await this._replace(Gio.File.new_for_path(`${file.get_path()}.headroom-backup`), bytes, null);
        // The etag makes this fail if the file changed in the meantime.
        await this._replace(file, new TextEncoder().encode(`${JSON.stringify(next, null, 2)}\n`), etag);
    }

    /** The oldest version of Claude Code used in the last week, from its logs. */
    async _version(folder) {
        const projects = Gio.File.new_for_path(GLib.build_filenamev([folder, 'projects']));
        const attributes = 'standard::name,standard::type,time::modified';
        const since = Date.now() / 1000 - VERSION_DAYS * 86400;
        const time = info => info.get_attribute_uint64('time::modified');
        const logs = [];
        try {
            for (const dir of await listFiles(projects, attributes, this._cancellable)) {
                if (dir.get_file_type() !== Gio.FileType.DIRECTORY)
                    continue;
                const parent = projects.get_child(dir.get_name());
                for (const info of await listFiles(parent, attributes, this._cancellable)) {
                    if (info.get_name().endsWith('.jsonl') && time(info) >= since)
                        logs.push([time(info), parent.get_child(info.get_name())]);
                }
            }
            logs.sort((a, b) => b[0] - a[0]);
            const texts = await Promise.all(logs.slice(0, VERSION_FILES).map(async ([, file]) => {
                const stream = await call(file, 'read', GLib.PRIORITY_DEFAULT, this._cancellable);
                const bytes = await call(stream, 'read_bytes', VERSION_BYTES, GLib.PRIORITY_DEFAULT, this._cancellable);
                stream.close_async(GLib.PRIORITY_LOW, null, null);
                return decode(bytes.toArray());
            }));
            return oldestVersion(texts);
        } catch (e) {
            if (isError(e, Gio.IOErrorEnum.CANCELLED))
                throw e;
            return null;
        }
    }
}
