// SPDX-License-Identifier: MIT
//
// What Claude Code is doing right now, from the small files that
// hooks/activity.sh writes: which state each session is in, which one the top
// bar shows, and how the animations move. Also adds and removes Headroom's
// entries in Claude Code's settings. Pure functions only, so they can be
// tested with plain gjs; lib/activityStore.js does the file access.

/** Labels for the tools Claude Code uses. Any other tool is "Using tool". */
const TOOL_LABELS = {
    Bash: 'Running command',
    PowerShell: 'Running command',
    Edit: 'Editing',
    MultiEdit: 'Editing',
    NotebookEdit: 'Editing',
    Write: 'Writing',
    Read: 'Reading',
    Grep: 'Searching',
    Glob: 'Searching',
    ToolSearch: 'Searching',
    WebFetch: 'Browsing web',
    WebSearch: 'Searching web',
    Agent: 'Delegating',
    Task: 'Delegating',
    TodoWrite: 'Planning',
    TaskCreate: 'Planning',
    TaskUpdate: 'Planning',
    EnterPlanMode: 'Planning',
};

/** Shown while Claude thinks, one per stretch of thinking. */
export const THINKING_WORDS = [
    'Thinking', 'Pondering', 'Tinkering', 'Untangling', 'Sketching', 'Mulling', 'Puzzling',
    'Weighing', 'Brewing', 'Plotting', 'Digging', 'Mapping', 'Musing', 'Reasoning',
    'Scheming', 'Shaping', 'Sifting', 'Tracing', 'Whittling', 'Wondering',
];

/** `activity-motion` values and their names, in menu order. */
export const MOTIONS = [['orbit', 'Orbit'], ['burst', 'Burst'], ['wave', 'Wave']];

const QUESTION_TOOL = 'AskUserQuestion';
// "Done" stays in the top bar this long.
const DONE_SECONDS = 10;
// A permission request that is settled within this long, by a rule or another
// hook, never needed anyone.
const SETTLE_SECONDS = 1;
// Older versions of Claude Code don't say when someone interrupts them, so
// thinking that goes quiet for this long is taken to be over.
const QUIET_SECONDS = 15 * 60;

/** How the top bar ranks sessions, most urgent first. */
const URGENCY = {attention: 0, stopped: 1, working: 2, done: 3, idle: 4};

/**
 * Reads one session file.
 *
 * @param {string} text file contents
 * @returns {object|null} the session, or null if the file makes no sense
 */
export function parseSession(text) {
    let json;
    try {
        json = JSON.parse(text);
    } catch {
        return null;
    }
    if (!json || json.v !== 1 || typeof json.event !== 'string' || typeof json.session !== 'string' ||
        !json.session || !Number.isFinite(json.at))
        return null;
    const str = v => (typeof v === 'string' ? v : '');
    const num = v => (Number.isFinite(v) ? v : 0);
    return {
        id: json.session,
        event: json.event,
        tool: str(json.tool),
        detail: str(json.detail),
        cwd: str(json.cwd),
        pid: num(json.pid),
        started: num(json.started),
        at: json.at,
        log: str(json.log),
    };
}

/**
 * The word for a stretch of thinking: always the same for the same stretch,
 * and usually a new one for the next.
 *
 * @param {object} session from parseSession
 * @returns {string}
 */
export function thinkingWord(session) {
    let h = 7;
    for (const c of `${session.id}${session.at}`)
        h = (h * 31 + c.charCodeAt(0)) % 1000003;
    return THINKING_WORDS[h % THINKING_WORDS.length];
}

/**
 * Turns a session's last event into what to show.
 *
 * @param {object} session from parseSession
 * @param {number} now time in seconds
 * @returns {{kind: 'working'|'attention'|'stopped'|'done'|'idle', label: string}}
 */
export function describe(session, now) {
    const {event, tool, detail} = session;
    const age = now - session.at;
    const thinking = () => (age > QUIET_SECONDS
        ? {kind: 'idle', label: 'Idle'}
        : {kind: 'working', label: thinkingWord(session)});
    const usingTool = () => ({kind: 'working', label: Object.hasOwn(TOOL_LABELS, tool) ? TOOL_LABELS[tool] : 'Using tool'});

    switch (event) {
    case 'UserPromptSubmit':
    case 'PostToolUse':
    case 'PostToolUseFailure':
        return thinking();
    case 'PreToolUse':
        return usingTool();
    case 'PermissionRequest':
        if (age < SETTLE_SECONDS)
            return usingTool();
        // falls through
    case 'Notification':
        return tool === QUESTION_TOOL || detail.startsWith('elicitation')
            ? {kind: 'attention', label: 'Has a question'}
            : {kind: 'attention', label: 'Needs permission'};
    case 'PreCompact':
        return {kind: 'working', label: 'Compacting'};
    case 'PostCompact':
        // Claude carries on after compacting by itself, but not after /compact.
        return detail === 'manual' ? {kind: 'idle', label: 'Idle'} : thinking();
    case 'Stop':
        return detail === 'background'
            ? {kind: 'working', label: 'Delegating'}
            : {kind: 'done', label: 'Done'};
    case 'StopFailure':
        return {kind: 'stopped', label: detail === 'rate_limit' ? 'Limit reached' : 'Stopped'};
    default:
        return {kind: 'idle', label: 'Idle'};
    }
}

/**
 * The folder a session works in, as a short name.
 *
 * @param {string} cwd working directory
 * @returns {string}
 */
export function folderName(cwd) {
    return cwd.replace(/[/\\]+$/, '').split(/[/\\]/).pop() || cwd || 'Claude Code';
}

/**
 * Formats time spent: "8s", "1m 12s", "1h 04m".
 *
 * @param {number} seconds seconds
 * @returns {string}
 */
export function formatElapsed(seconds) {
    const s = Math.max(0, Math.floor(seconds));
    if (s < 60)
        return `${s}s`;
    if (s < 3600)
        return `${Math.floor(s / 60)}m ${s % 60}s`;
    return `${Math.floor(s / 3600)}h ${String(Math.floor(s % 3600 / 60)).padStart(2, '0')}m`;
}

/**
 * Lists the open sessions for the menu, most urgent first, then the most
 * recently active. Sessions in folders of the same name get the parent folder
 * too.
 *
 * @param {object[]} sessions from parseSession
 * @param {number} now time in seconds
 * @returns {Array<{id: string, kind: string, label: string, name: string, time: string, at: number}>}
 */
export function activityRows(sessions, now) {
    const names = sessions.map(s => folderName(s.cwd));
    return sessions.map((s, i) => {
        const {kind, label} = describe(s, now);
        const age = now - s.at;
        let time = '';
        if (kind === 'working')
            time = s.started ? formatElapsed(now - s.started) : '';
        else if (kind === 'attention')
            time = formatElapsed(age);
        else if (kind !== 'idle')
            time = age < 60 ? 'just now' : `${formatElapsed(age).split(' ')[0]} ago`;
        const twin = sessions.some((o, j) => j !== i && names[j] === names[i] && o.cwd !== s.cwd);
        const parent = twin ? folderName(s.cwd.replace(/[/\\]+[^/\\]*[/\\]*$/, '')) : '';
        return {id: s.id, kind, label, name: parent ? `${parent}/${names[i]}` : names[i], time, at: s.at};
    }).sort((a, b) => URGENCY[a.kind] - URGENCY[b.kind] || b.at - a.at || a.id.localeCompare(b.id));
}

/**
 * Sums up the open sessions: what the first is doing and where, and a count.
 *
 * @param {object[]} rows from activityRows
 * @returns {{detail: string, text: string, attention: boolean}}
 */
export function sessionsSummary(rows) {
    const waiting = rows.filter(r => r.kind === 'attention');
    if (waiting.length === 1)
        return {detail: `in ${waiting[0].name}`, text: waiting[0].label, attention: true};
    if (waiting.length)
        return {detail: '', text: `${waiting.length} need you`, attention: true};
    const busy = rows.find(r => r.kind === 'working');
    const detail = busy ? `${busy.label.toLowerCase()} in ${busy.name}` : '';
    return {detail, text: rows.length ? `${rows.length} open` : 'None open', attention: false};
}

/**
 * Picks what the top bar shows, or null for nothing. Done goes away by itself,
 * and like a stop it also goes once the menu has been opened.
 *
 * @param {object[]} rows from activityRows
 * @param {number} now time in seconds
 * @param {number} seenAt when the menu was last opened, in seconds
 * @returns {object|null}
 */
export function panelActivity(rows, now, seenAt) {
    return rows.find(r => {
        switch (r.kind) {
        case 'attention':
        case 'working':
            return true;
        case 'stopped':
            return r.at > seenAt;
        case 'done':
            return r.at > seenAt && now - r.at < DONE_SECONDS;
        default:
            return false;
        }
    }) ?? null;
}

// --- Animation -----------------------------------------------------------

/** Seconds each animation takes to repeat. */
export const MOTION_SECONDS = {orbit: 1.5, burst: 2.4, wave: 1.8};

// Eases back and forth between 0 and 1.
const swing = t => (1 - Math.cos(2 * Math.PI * t)) / 2;

/**
 * One frame of an animation, as strokes on a 1 by 1 square. A dot is a stroke
 * with no length; every stroke has round ends.
 *
 * @param {string} motion `activity-motion` value
 * @param {number} t how far through the loop, 0 to 1
 * @returns {Array<{x1: number, y1: number, x2: number, y2: number, width: number, alpha: number}>}
 */
export function motionFrame(motion, t) {
    if (motion === 'burst') {
        // Eight rays, growing one after another. They leave the center open,
        // since they would run into a blob there at this size.
        return [0, 1, 2, 3, 4, 5, 6, 7].map(i => {
            const a = i * Math.PI / 4;
            const [x, y] = [Math.sin(a), -Math.cos(a)];
            const r = 0.24 + 0.2 * swing(t - i / 8);
            return {x1: 0.5 + 0.17 * x, y1: 0.5 + 0.17 * y, x2: 0.5 + r * x, y2: 0.5 + r * y, width: 0.1, alpha: 1};
        });
    }
    if (motion === 'wave') {
        return [0, 1, 2].map(i => {
            const h = 0.08 + 0.27 * swing(t - i * 0.18);
            const x = 0.2 + 0.3 * i;
            return {x1: x, y1: 0.5 - h, x2: x, y2: 0.5 + h, width: 0.16, alpha: 1};
        });
    }
    // Three dots circling, the leading one largest.
    return [[0.32, 1], [0.25, 0.7], [0.18, 0.45]].map(([width, alpha], i) => {
        const a = 2 * Math.PI * (t - i / 3);
        const x = 0.5 + 0.32 * Math.sin(a);
        const y = 0.5 - 0.32 * Math.cos(a);
        return {x1: x, y1: y, x2: x, y2: y, width, alpha};
    });
}

/**
 * The still marks for the other states, in the same form as motionFrame.
 *
 * @param {string} kind from describe
 * @returns {Array<object>}
 */
export function stillFrame(kind) {
    const line = (x1, y1, x2, y2, width) => ({x1, y1, x2, y2, width, alpha: 1});
    switch (kind) {
    case 'attention':
        return [line(0.5, 0.5, 0.5, 0.5, 0.56)];
    case 'stopped':
        return [line(0.5, 0.18, 0.5, 0.54, 0.18), line(0.5, 0.83, 0.5, 0.83, 0.19)];
    case 'done':
        return [line(0.2, 0.53, 0.41, 0.73, 0.12), line(0.41, 0.73, 0.8, 0.29, 0.12)];
    default:
        return [line(0.5, 0.5, 0.5, 0.5, 0.28)];
    }
}

// --- Claude Code's settings ----------------------------------------------

/**
 * The hooks Headroom uses, and the first version of Claude Code with each.
 * A version that meets a name it doesn't know ignores every hook in the file,
 * so only the ones it has may be added.
 */
const HOOK_EVENTS = [
    ['SessionStart', '0'],
    ['SessionEnd', '0'],
    ['UserPromptSubmit', '0'],
    ['PreToolUse', '0'],
    ['PostToolUse', '0'],
    ['Notification', '0'],
    ['PreCompact', '0'],
    ['Stop', '0'],
    ['PermissionRequest', '2.1.2'],
    ['PostToolUseFailure', '2.1.2'],
    ['PostCompact', '2.1.76'],
    ['StopFailure', '2.1.78'],
    ['Interrupt', '2.1.335'],
];
const SCRIPT_NAME = 'activity.sh';
// Both have to be in a command for it to be taken as Headroom's own.
const isOurs = h => typeof h?.command === 'string' &&
    /headroom/i.test(h.command) && h.command.includes(SCRIPT_NAME);

/**
 * Compares versions such as "2.1.78".
 *
 * @param {string} a version
 * @param {string} b version
 * @returns {number} negative when a is older
 */
export function compareVersions(a, b) {
    const [x, y] = [a, b].map(v => v.split('.').map(n => parseInt(n, 10) || 0));
    for (let i = 0; i < 3; i++) {
        if ((x[i] ?? 0) !== (y[i] ?? 0))
            return (x[i] ?? 0) - (y[i] ?? 0);
    }
    return 0;
}

/**
 * The oldest version of Claude Code named in the starts of some session logs.
 *
 * @param {string[]} texts pieces of session logs
 * @returns {string|null}
 */
export function oldestVersion(texts) {
    const versions = texts.map(t => t.match(/"version":"(\d+\.\d+\.\d+)/)?.[1]).filter(Boolean);
    return versions.sort(compareVersions)[0] ?? null;
}

/**
 * Hooks that a version of Claude Code knows.
 *
 * @param {string|null} version oldest version in use, or null if not known
 * @returns {string[]}
 */
export function hookEvents(version) {
    return HOOK_EVENTS.filter(([, since]) => compareVersions(version ?? '0', since) >= 0).map(([name]) => name);
}

/**
 * The shell command for a hook. It does nothing if the script is gone, and
 * otherwise replaces the shell, so the script's parent is Claude Code itself.
 *
 * @param {string} script path of the installed script
 * @param {string} event hook name
 * @returns {string}
 */
export function hookCommand(script, event) {
    const quoted = `'${script.replaceAll('\'', '\'\\\'\'')}'`;
    return `if [ -r ${quoted} ]; then exec sh ${quoted} ${event}; fi`;
}

function checkSettings(settings) {
    const plain = v => v && typeof v === 'object' && !Array.isArray(v);
    if (!plain(settings) || (settings.hooks !== undefined && !plain(settings.hooks)))
        throw new Error('Claude Code’s settings aren’t in a form Headroom knows');
    for (const groups of Object.values(settings.hooks ?? {})) {
        if (!Array.isArray(groups))
            throw new Error('Claude Code’s settings aren’t in a form Headroom knows');
    }
}

/**
 * Takes Headroom's hooks out of Claude Code's settings and leaves the rest.
 *
 * @param {object} settings contents of settings.json (not modified)
 * @returns {object}
 */
export function removeHooks(settings) {
    checkSettings(settings);
    if (!settings.hooks)
        return settings;
    const hooks = {};
    let found = false;
    for (const [event, groups] of Object.entries(settings.hooks)) {
        const kept = [];
        for (const group of groups) {
            const ours = Array.isArray(group?.hooks) && group.hooks.some(isOurs);
            found ||= ours;
            const rest = ours ? {...group, hooks: group.hooks.filter(h => !isOurs(h))} : group;
            if (!ours || rest.hooks.length)
                kept.push(rest);
        }
        if (kept.length || !groups.length)
            hooks[event] = kept;
    }
    if (!found)
        return settings;
    const out = {...settings, hooks};
    if (!Object.keys(hooks).length)
        delete out.hooks;
    return out;
}

/**
 * Puts Headroom's hooks into Claude Code's settings, replacing any it added
 * before.
 *
 * @param {object} settings contents of settings.json (not modified)
 * @param {string} script path of the installed script
 * @param {string|null} version oldest version of Claude Code in use
 * @returns {object}
 */
export function addHooks(settings, script, version) {
    const out = removeHooks(settings);
    const hooks = {...out.hooks};
    for (const event of hookEvents(version)) {
        hooks[event] = [...hooks[event] ?? [], {
            hooks: [{type: 'command', command: hookCommand(script, event), timeout: 5}],
        }];
    }
    return {...out, hooks};
}
