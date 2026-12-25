// SPDX-License-Identifier: MIT
//
// Finds the window a Claude Code session runs in. The terminal or editor that
// opened the window is one of the session's parent processes. Pure functions
// only, so they can be tested with plain gjs.

const MAX_DEPTH = 32;

/**
 * The parent process in the contents of /proc/<pid>/stat. The name before it
 * is in brackets, and can itself hold spaces and brackets.
 *
 * @param {string} stat file contents
 * @returns {number} 0 if there is none
 */
export function parentPid(stat) {
    const fields = stat.slice(stat.lastIndexOf(')') + 1).trim().split(' ');
    const pid = Number(fields[1]);
    return Number.isInteger(pid) && pid > 0 ? pid : 0;
}

/**
 * A process and its parents, nearest first, without the first process of all.
 *
 * @param {number} pid process id
 * @param {function(number): number} parentOf gives a process's parent, or 0
 * @returns {number[]}
 */
export function processChain(pid, parentOf) {
    const chain = [];
    while (pid > 1 && chain.length < MAX_DEPTH && !chain.includes(pid)) {
        chain.push(pid);
        pid = parentOf(pid);
    }
    return chain;
}

/**
 * Picks the session's window, or null when there is none or no telling which.
 * Some terminals and editors run all their windows as one process. Then only
 * a title that names the session's folder, and no other window's does, counts.
 *
 * @param {number[]} chain from processChain
 * @param {string} folder name of the session's folder
 * @param {Array<{pid: number, title: string}>} windows open windows
 * @returns {object|null} one of `windows`
 */
export function sessionWindow(chain, folder, windows) {
    for (const pid of chain) {
        const own = windows.filter(w => w.pid === pid);
        if (own.length === 1)
            return own[0];
        if (own.length) {
            const named = folder ? own.filter(w => titleNames(w.title, folder)) : [];
            return named.length === 1 ? named[0] : null;
        }
    }
    return null;
}

/** Whether a title has the folder's name as a word of its own. */
function titleNames(title, folder) {
    const edge = c => !c || !/[\p{L}\p{N}_.-]/u.test(c);
    for (let i = title.indexOf(folder); i >= 0; i = title.indexOf(folder, i + 1)) {
        if (edge(title[i - 1]) && edge(title[i + folder.length]))
            return true;
    }
    return false;
}
