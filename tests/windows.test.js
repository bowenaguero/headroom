// SPDX-License-Identifier: MIT
// Run with: gjs -m tests/windows.test.js

import System from 'system';

import {parentPid, processChain, sessionWindow} from '../headroom@bowenaguero.github.io/lib/windows.js';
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

test('parentPid reads past any process name', () => {
    eq(parentPid('42 (claude) S 7 42 42 0'), 7);
    eq(parentPid('42 (a) S 9 (b c) S 7 42'), 7);
    eq([parentPid(''), parentPid('1 (init) S 0 1')], [0, 0]);
});

test('processChain stops at the top, and at a loop', () => {
    const parents = {9: 7, 7: 3, 3: 1};
    eq(processChain(9, p => parents[p] ?? 0), [9, 7, 3]);
    eq(processChain(5, p => (p === 5 ? 6 : 5)), [5, 6]);
    eq(processChain(0, () => 0), []);
});

const win = (pid, title = '') => ({pid, title});

test('sessionWindow finds the nearest parent with a window', () => {
    const terminal = win(7, 'x');
    eq(sessionWindow([9, 7, 3], 'app', [win(3), terminal, win(8)]) === terminal, true);
    eq(sessionWindow([9, 7, 3], 'app', [win(8)]), null, 'in tmux, say');
    eq(sessionWindow([], 'app', [win(8)]), null);
});

test('sessionWindow only trusts a title that tells windows apart', () => {
    const app = win(7, 'main.js - app - Visual Studio Code');
    eq(sessionWindow([9, 7], 'app', [app, win(7, 'main.js - web-app - Visual Studio Code')]) === app, true);
    eq(sessionWindow([9, 7], 'app', [app, win(7, 'app')]), null, 'two match');
    eq(sessionWindow([9, 7], 'app', [win(7, 'Terminal'), win(7, 'Terminal')]), null, 'none match');
    eq(sessionWindow([9, 7], '', [app, win(7)]), null);
});

print(`\n${passes} passed, ${failures} failed`);
if (failures > 0)
    System.exit(1);
