// SPDX-License-Identifier: MIT
//
// Reads Claude Code's session logs on this computer, incrementally: each
// file is read from where the last scan stopped, so a refresh only parses
// what Claude Code wrote since. All file access is asynchronous and done in
// chunks, so GNOME Shell never waits on the disk. Nothing is written or sent
// anywhere; see lib/localUsage.js for what is kept from each line.

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {UsageLedger, completeLines, parseLine} from './localUsage.js';

const ATTRIBUTES = 'standard::name,standard::type,standard::size,time::modified';
const CHUNK_BYTES = 512 * 1024;
// A line longer than this is skipped rather than held in memory.
const MAX_LINE_BYTES = 16 * 1024 * 1024;
// projects/<project>/<session>.jsonl, plus <session>/subagents/*.jsonl.
const MAX_DEPTH = 3;

/**
 * Folders that may hold Claude Code's projects/ folder: the configured one,
 * or $CLAUDE_CONFIG_DIR, or both ~/.claude and ~/.config/claude.
 *
 * @param {Gio.Settings} settings extension settings
 * @returns {string[]} paths of projects/ folders
 */
export function projectDirs(settings) {
    const home = GLib.get_home_dir();
    let dirs;
    const configured = settings.get_string('claude-config-dir').trim();
    if (configured)
        dirs = [configured.startsWith('~/') ? GLib.build_filenamev([home, configured.slice(2)]) : configured];
    else if (GLib.getenv('CLAUDE_CONFIG_DIR'))
        dirs = GLib.getenv('CLAUDE_CONFIG_DIR').split(',').map(d => d.trim()).filter(Boolean);
    else
        dirs = [GLib.build_filenamev([home, '.claude']), GLib.build_filenamev([GLib.get_user_config_dir(), 'claude'])];
    return dirs.map(d => GLib.build_filenamev([d, 'projects']));
}

function isNotFound(e) {
    return e?.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.NOT_FOUND) ||
        e?.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.NOT_DIRECTORY);
}

function enumerate(dir, cancellable) {
    return new Promise((resolve, reject) => {
        dir.enumerate_children_async(ATTRIBUTES, Gio.FileQueryInfoFlags.NONE, GLib.PRIORITY_LOW, cancellable, (d, res) => {
            try {
                resolve(d.enumerate_children_finish(res));
            } catch (e) {
                reject(e);
            }
        });
    });
}

function nextFiles(enumerator, cancellable) {
    return new Promise((resolve, reject) => {
        enumerator.next_files_async(64, GLib.PRIORITY_LOW, cancellable, (en, res) => {
            try {
                resolve(en.next_files_finish(res));
            } catch (e) {
                reject(e);
            }
        });
    });
}

function openRead(file, cancellable) {
    return new Promise((resolve, reject) => {
        file.read_async(GLib.PRIORITY_LOW, cancellable, (f, res) => {
            try {
                resolve(f.read_finish(res));
            } catch (e) {
                reject(e);
            }
        });
    });
}

function readBytes(stream, count, cancellable) {
    return new Promise((resolve, reject) => {
        stream.read_bytes_async(count, GLib.PRIORITY_LOW, cancellable, (s, res) => {
            try {
                resolve(s.read_bytes_finish(res).toArray());
            } catch (e) {
                reject(e);
            }
        });
    });
}

function concat(a, b) {
    if (a.length === 0)
        return b;
    const out = new Uint8Array(a.length + b.length);
    out.set(a, 0);
    out.set(b, a.length);
    return out;
}

export class LocalLogScanner {
    /**
     * @param {() => string[]} dirs returns the projects/ folders to read
     */
    constructor(dirs) {
        this._dirs = dirs;
        this._roots = '';
        // Read offsets by path. Kept in memory only.
        this._files = new Map();
        this._cancellable = new Gio.Cancellable();
        this._running = null;
        this.ledger = new UsageLedger();
        this.lastScan = 0;
    }

    /**
     * Reads what was added to the logs since the last scan. Files not
     * changed since `since` are skipped, and older events are dropped.
     * Overlapping calls share one scan.
     *
     * @param {number} since earliest time of interest in ms
     * @returns {Promise<UsageLedger>}
     */
    scan(since) {
        if (!this._running) {
            this._running = this._scan(since).finally(() => {
                this._running = null;
            });
        }
        return this._running;
    }

    /** Forgets everything read so far. */
    reset() {
        this._files.clear();
        this.ledger.clear();
        this.lastScan = 0;
    }

    /** Stops a scan in progress. */
    destroy() {
        this._cancellable.cancel();
    }

    async _scan(since) {
        const roots = this._dirs();
        if (roots.join('\n') !== this._roots) {
            this.reset();
            this._roots = roots.join('\n');
        }
        const files = [];
        for (const root of roots)
            await this._collect(Gio.File.new_for_path(root), null, 0, files);

        const present = new Set();
        for (const f of files) {
            present.add(f.path);
            if (f.mtime < since)
                continue;
            try {
                await this._readNew(f);
            } catch (e) {
                if (this._cancellable.is_cancelled())
                    throw e;
                // A file that vanished or cannot be read is not worth failing over.
                if (!isNotFound(e))
                    console.warn(`Headroom: could not read a Claude Code log: ${e.message}`);
            }
        }
        for (const path of this._files.keys()) {
            if (!present.has(path))
                this._files.delete(path);
        }
        this.ledger.prune(since);
        this.lastScan = Date.now();
        return this.ledger;
    }

    async _collect(dir, folder, depth, out) {
        let enumerator;
        try {
            enumerator = await enumerate(dir, this._cancellable);
        } catch (e) {
            if (this._cancellable.is_cancelled())
                throw e;
            // No Claude Code here, or a folder vanished mid-scan.
            if (!isNotFound(e))
                console.warn(`Headroom: could not list Claude Code logs: ${e.message}`);
            return;
        }
        try {
            for (;;) {
                const infos = await nextFiles(enumerator, this._cancellable);
                if (infos.length === 0)
                    break;
                for (const info of infos) {
                    const name = info.get_name();
                    const type = info.get_file_type();
                    const child = dir.get_child(name);
                    if (type === Gio.FileType.DIRECTORY) {
                        if (depth < MAX_DEPTH)
                            await this._collect(child, folder ?? name, depth + 1, out);
                    } else if (folder && type === Gio.FileType.REGULAR && name.endsWith('.jsonl')) {
                        const mtime = info.get_modification_date_time()?.to_unix() ?? 0;
                        out.push({file: child, path: child.get_path(), folder, size: info.get_size(), mtime: mtime * 1000});
                    }
                }
            }
        } finally {
            enumerator.close_async(GLib.PRIORITY_LOW, null, null);
        }
    }

    async _readNew({file, path, folder, size}) {
        let offset = this._files.get(path) ?? 0;
        // A shorter file was rewritten: read it again. Replies seen before
        // are recognized by their ids and not counted twice.
        if (size < offset)
            offset = 0;
        if (size === offset)
            return;

        const stream = await openRead(file, this._cancellable);
        try {
            if (offset > 0)
                stream.seek(offset, GLib.SeekType.SET, this._cancellable);
            let pending = new Uint8Array(0);
            for (;;) {
                const chunk = await readBytes(stream, CHUNK_BYTES, this._cancellable);
                if (chunk.length === 0)
                    break;
                const bytes = concat(pending, chunk);
                const {lines, consumed} = completeLines(bytes);
                for (const line of lines) {
                    const event = parseLine(line);
                    if (event)
                        this.ledger.add(folder, event);
                }
                offset += consumed;
                pending = bytes.subarray(consumed);
                if (pending.length > MAX_LINE_BYTES) {
                    // Drop it. The rest of the line, up to its newline, is
                    // not valid JSON on its own and gets ignored.
                    offset += pending.length;
                    pending = new Uint8Array(0);
                }
            }
        } finally {
            stream.close_async(GLib.PRIORITY_LOW, null, null);
        }
        this._files.set(path, offset);
    }
}
