// SPDX-License-Identifier: MIT
//
// Token usage and estimated cost from Claude Code's local session logs
// (<config>/projects/<project>/<session>.jsonl). Pure functions only, so they
// can be tested with plain gjs; lib/localLogs.js reads the files.
//
// Only token counts, model names, times and project folder names are kept.
// Prompts, replies and file contents in the logs are never stored.

const MTOK = 1e6;

/**
 * List prices in US dollars per million tokens: input, output, and cache
 * reads where they are not the usual tenth of the input price. Cache writes
 * cost 1.25x input for the 5-minute cache and 2x for the 1-hour cache.
 *
 * Matched against the family and version parsed from a model id, newest
 * first; the first entry whose version is at or below the model's wins.
 */
const PRICES = {
    fable: [
        {from: 5.2, input: 8, output: 40, cacheRead: 0.2},
        {from: 5.1, input: 10, output: 50, cacheRead: 0.25},
        {from: 5, input: 10, output: 50, cacheRead: 1},
    ],
    opus: [
        {from: 5.5, input: 4, output: 20, cacheRead: 0.2},
        {from: 4.5, input: 5, output: 25},
        {from: 3, input: 15, output: 75},
    ],
    sonnet: [
        {from: 5.5, input: 2, output: 10, cacheRead: 0.1},
        {from: 5, input: 2, output: 10},
        {from: 3, input: 3, output: 15},
    ],
    haiku: [
        // Above 100K tokens of prompt the price goes up to $0.50 / $2.50.
        {from: 5.5, input: 0.1, output: 0.5, longInput: 0.5, longOutput: 2.5, longAbove: 100000},
        {from: 4.5, input: 1, output: 5},
        {from: 3.5, input: 0.8, output: 4},
        {from: 3, input: 0.25, output: 1.25},
    ],
};
// Mythos models are priced like the Fable release of the same number.
PRICES.mythos = PRICES.fable;

const FAMILIES = Object.keys(PRICES);

/**
 * Works out the family and version of a model id, from the current form
 * ("claude-opus-4-5-20251101", "claude-sonnet-5-5") or the older one
 * ("claude-3-5-haiku-20241022"), with or without a cloud provider prefix.
 *
 * @param {string} model model id from the log
 * @returns {{key: string, label: string, family: string|null, version: number|null}}
 */
export function modelInfo(model) {
    const id = String(model ?? '').toLowerCase();
    const fam = `(${FAMILIES.join('|')})`;
    let m = id.match(new RegExp(`claude-${fam}-(\\d+)(?:[-.](\\d)(?!\\d))?`));
    let family, major, minor;
    if (m) {
        [, family, major, minor] = m;
    } else {
        m = id.match(new RegExp(`claude-(\\d+)(?:[-.](\\d))?-${fam}`));
        if (m)
            [, major, minor, family] = m;
    }
    if (!family) {
        const key = id.replace(/^.*?(claude-)/, '$1') || 'unknown';
        return {key, label: model || 'Unknown', family: null, version: null};
    }
    const version = Number(major) + (minor ? Number(minor) / 10 : 0);
    const versionText = minor ? `${major}.${minor}` : major;
    return {
        key: `${family}-${versionText}`,
        label: `${family[0].toUpperCase()}${family.slice(1)} ${versionText}`,
        family,
        version,
    };
}

/**
 * List prices for a model, or null for a model Headroom does not know.
 *
 * @param {string} model model id
 * @returns {object|null}
 */
export function pricesFor(model) {
    const {family, version} = modelInfo(model);
    if (!family)
        return null;
    return PRICES[family].find(p => version >= p.from - 1e-9) ?? null;
}

/**
 * Estimated cost of one request in US dollars at API list prices, or null
 * if the model's price is not known.
 *
 * @param {object} e event from parseLine
 * @returns {number|null}
 */
export function eventCost(e) {
    const p = pricesFor(e.model);
    if (!p)
        return null;
    const prompt = e.input + e.cacheWrite5m + e.cacheWrite1h + e.cacheRead;
    const long = p.longAbove && prompt > p.longAbove;
    const input = long ? p.longInput : p.input;
    const output = long ? p.longOutput : p.output;
    const cacheRead = p.cacheRead ?? input * 0.1;
    return (e.input * input +
        e.output * output +
        e.cacheWrite5m * input * 1.25 +
        e.cacheWrite1h * input * 2 +
        e.cacheRead * cacheRead) / MTOK;
}

function count(v) {
    return Number.isFinite(v) && v > 0 ? v : 0;
}

/**
 * Reads one line of a session log. Returns a usage event for an assistant
 * reply that reports token usage, and null for anything else, including
 * malformed lines.
 *
 * @param {string} line one JSON line
 * @returns {object|null} {key, t, model, cwd, input, output, cacheWrite5m, cacheWrite1h, cacheRead, sidechain};
 *   `sidechain` marks a subagent's reply
 */
export function parseLine(line) {
    // Most lines are prompts and tool output; skip them before parsing.
    if (!line.includes('"usage"') || !line.includes('"assistant"'))
        return null;
    let json;
    try {
        json = JSON.parse(line);
    } catch {
        return null;
    }
    if (!json || json.type !== 'assistant' || typeof json.message !== 'object' || !json.message)
        return null;
    const {message} = json;
    const usage = message.usage;
    const model = message.model;
    // "<synthetic>" marks messages Claude Code made up itself, such as errors.
    if (!usage || typeof model !== 'string' || !model || model.startsWith('<'))
        return null;
    const t = Date.parse(json.timestamp);
    if (!Number.isFinite(t))
        return null;

    const cacheWrite = count(usage.cache_creation_input_tokens);
    // Newer logs split cache writes by lifetime; older ones count them as
    // 5-minute writes. Anything the split leaves out is also a 5-minute write.
    const split = usage.cache_creation ?? {};
    const cacheWrite1h = count(split.ephemeral_1h_input_tokens);
    const cacheWrite5m = Math.max(count(split.ephemeral_5m_input_tokens), cacheWrite - cacheWrite1h);

    const event = {
        // A reply is logged once per content block, each with the same usage,
        // so the message and request ids identify the reply.
        key: message.id ? `${message.id}:${json.requestId ?? ''}` : null,
        t,
        model,
        cwd: typeof json.cwd === 'string' ? json.cwd : null,
        input: count(usage.input_tokens),
        output: count(usage.output_tokens),
        cacheWrite5m,
        cacheWrite1h,
        cacheRead: count(usage.cache_read_input_tokens),
        sidechain: json.isSidechain === true,
    };
    if (eventTokens(event) === 0)
        return null;
    return event;
}

/**
 * All the tokens of an event: input, output, cache writes and reads.
 *
 * @param {object} e event
 * @returns {number}
 */
export function eventTokens(e) {
    return e.input + e.output + e.cacheWrite5m + e.cacheWrite1h + e.cacheRead;
}

/**
 * Splits bytes read from a log into complete lines. The part after the last
 * newline is left for the next read, as Claude Code may still be writing it.
 *
 * @param {Uint8Array} bytes bytes from the current read offset
 * @returns {{lines: string[], consumed: number}} lines and how many bytes they used
 */
export function completeLines(bytes) {
    const end = bytes.lastIndexOf(0x0a);
    if (end < 0)
        return {lines: [], consumed: 0};
    const text = new TextDecoder().decode(bytes.subarray(0, end));
    return {lines: text.split('\n'), consumed: end + 1};
}

/**
 * Claude Code names each project folder after the working directory with
 * every character other than a letter or digit replaced by "-".
 *
 * @param {string} path working directory
 * @returns {string}
 */
export function encodeProjectPath(path) {
    return path.replace(/[^a-zA-Z0-9]/g, '-');
}

/**
 * A short, readable project name: the last part of the working directory
 * the folder was named after, or the end of the folder name.
 *
 * @param {string} folder project folder name under projects/
 * @param {string|null} cwd a working directory seen in the folder's logs
 * @returns {string}
 */
export function projectName(folder, cwd) {
    if (cwd) {
        const base = cwd.replace(/[/\\]+$/, '').split(/[/\\]/).pop();
        if (base && encodeProjectPath(cwd) === folder)
            return base;
    }
    const parts = folder.split('-').filter(Boolean);
    return parts.length ? parts[parts.length - 1] : folder || 'Unknown';
}

/**
 * Collects usage events, keeping one per reply.
 */
export class UsageLedger {
    constructor() {
        this._byKey = new Map();
        this._unkeyed = [];
        this._names = new Map();
    }

    /**
     * Adds an event logged under a project folder. A reply seen again keeps
     * whichever copy reports more tokens, since the last block of a reply can
     * carry the final output count.
     *
     * @param {string} folder project folder
     * @param {object} event event from parseLine
     */
    add(folder, event) {
        const e = {...event, folder};
        if (event.cwd && !this._names.has(folder)) {
            const name = projectName(folder, event.cwd);
            // Keep looking for the folder's own directory if a subdirectory came first.
            if (encodeProjectPath(event.cwd) === folder)
                this._names.set(folder, name);
        }
        if (!e.key) {
            this._unkeyed.push(e);
            return;
        }
        const seen = this._byKey.get(e.key);
        if (!seen || eventTokens(e) > eventTokens(seen))
            this._byKey.set(e.key, e);
    }

    /** Forgets every event. */
    clear() {
        this._byKey.clear();
        this._unkeyed = [];
        this._names.clear();
    }

    /**
     * Drops events older than `cutoff`, to bound memory.
     *
     * @param {number} cutoff time in ms
     */
    prune(cutoff) {
        for (const [k, e] of this._byKey) {
            if (e.t < cutoff)
                this._byKey.delete(k);
        }
        this._unkeyed = this._unkeyed.filter(e => e.t >= cutoff);
    }

    get size() {
        return this._byKey.size + this._unkeyed.length;
    }

    *events() {
        yield* this._byKey.values();
        yield* this._unkeyed;
    }

    /**
     * Totals from `since` to `until`, by project and by model, each list
     * sorted by estimated cost and then by tokens.
     *
     * @param {number} since start time in ms
     * @param {number} [until] end time in ms
     * @returns {{tokens: number, cost: number, requests: number, unpriced: number, projects: object[], models: object[]}}
     */
    summarize(since, until = Infinity) {
        const total = {tokens: 0, cost: 0, requests: 0, unpriced: 0};
        const projects = new Map();
        const models = new Map();
        const bump = (map, key, label, tokens, cost) => {
            let row = map.get(key);
            if (!row) {
                row = {key, label, tokens: 0, cost: 0, requests: 0};
                map.set(key, row);
            }
            row.tokens += tokens;
            row.cost += cost ?? 0;
            row.requests++;
        };
        for (const e of this.events()) {
            if (e.t < since || e.t >= until)
                continue;
            const tokens = eventTokens(e);
            const cost = eventCost(e);
            total.tokens += tokens;
            total.requests++;
            if (cost === null)
                total.unpriced++;
            else
                total.cost += cost;
            const name = this._names.get(e.folder) ?? projectName(e.folder, e.cwd);
            bump(projects, e.folder, name, tokens, cost);
            const info = modelInfo(e.model);
            bump(models, info.key, info.label, tokens, cost);
        }
        const order = (a, b) => b.cost - a.cost || b.tokens - a.tokens || a.label.localeCompare(b.label);
        return {
            ...total,
            projects: [...projects.values()].sort(order),
            models: [...models.values()].sort(order),
        };
    }
}

/**
 * Start of the range in ms: local midnight today, or midnight six days ago
 * for the last seven days including today.
 *
 * @param {'today'|'week'} range range
 * @param {Date} [now] current time, for tests
 * @returns {number}
 */
export function rangeStart(range, now = new Date()) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    if (range === 'week')
        d.setDate(d.getDate() - 6);
    return d.getTime();
}

/**
 * Formats a token count compactly: 950, 12.3K, 4.5M, 1.2B.
 *
 * @param {number} n tokens
 * @returns {string}
 */
export function formatTokens(n) {
    const units = [[1e9, 'B'], [1e6, 'M'], [1e3, 'K']];
    for (const [size, unit] of units) {
        if (n >= size) {
            const v = n / size;
            return `${v >= 100 ? Math.round(v) : Math.round(v * 10) / 10}${unit}`;
        }
    }
    return String(Math.round(n));
}

/**
 * Formats an estimated cost in dollars: "$0.42", "$12.30", "$1,204".
 *
 * @param {number} usd amount
 * @returns {string}
 */
export function formatCost(usd) {
    if (usd > 0 && usd < 0.01)
        return '<$0.01';
    if (usd >= 1000)
        return `$${Math.round(usd).toLocaleString('en-US')}`;
    return `$${usd.toFixed(2)}`;
}
