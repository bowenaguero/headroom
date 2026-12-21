// SPDX-License-Identifier: MIT
//
// Reads and writes the usage history file in the user's cache folder
// (~/.cache/headroom/history.json). The file only holds percentages and
// timestamps, never tokens or account details.

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {emptyHistory, parseHistory, serializeHistory} from './history.js';

export class HistoryStore {
    /**
     * @param {string} [path] file to use; defaults to the cache folder
     */
    constructor(path = GLib.build_filenamev([GLib.get_user_cache_dir(), 'headroom', 'history.json'])) {
        this._file = Gio.File.new_for_path(path);
        this._writing = Promise.resolve();
        this._cancellable = new Gio.Cancellable();
    }

    /**
     * Loads the history, or an empty one if there is no file yet or it
     * cannot be read.
     *
     * @returns {Promise<object>}
     */
    load() {
        return new Promise(resolve => {
            this._file.load_contents_async(this._cancellable, (f, res) => {
                try {
                    const [, contents] = f.load_contents_finish(res);
                    resolve(parseHistory(new TextDecoder().decode(contents)));
                } catch (e) {
                    if (!e.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.NOT_FOUND) &&
                        !e.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED))
                        console.warn(`Headroom: could not read usage history: ${e.message}`);
                    resolve(emptyHistory());
                }
            });
        });
    }

    /**
     * Saves the history. Writes are queued so they never overlap, and a
     * failure is logged rather than thrown: losing history is not fatal.
     *
     * @param {object} history history to save
     * @returns {Promise<void>}
     */
    save(history) {
        const text = serializeHistory(history);
        this._writing = this._writing.then(() => this._write(text));
        return this._writing;
    }

    _write(text) {
        if (this._cancellable.is_cancelled())
            return Promise.resolve();
        try {
            this._file.get_parent().make_directory_with_parents(null);
        } catch (e) {
            if (!e.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.EXISTS)) {
                console.warn(`Headroom: could not create the history folder: ${e.message}`);
                return Promise.resolve();
            }
        }
        const bytes = new GLib.Bytes(new TextEncoder().encode(text));
        return new Promise(resolve => {
            this._file.replace_contents_bytes_async(bytes, null, false,
                Gio.FileCreateFlags.REPLACE_DESTINATION, this._cancellable, (f, res) => {
                    try {
                        f.replace_contents_finish(res);
                    } catch (e) {
                        if (!e.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED))
                            console.warn(`Headroom: could not save usage history: ${e.message}`);
                    }
                    resolve();
                });
        });
    }

    /** Stops pending reads and writes. */
    destroy() {
        this._cancellable.cancel();
    }
}
