// SPDX-License-Identifier: MIT
//
// Reads Claude's public status page (https://status.claude.com/api) and picks
// out problems with Claude Code. Pure functions only, so they can be tested
// with plain gjs; lib/api.js makes the request.

const COMPONENT = 'Claude Code';

const TITLES = {
    degraded_performance: 'Claude Code is having problems',
    partial_outage: 'Claude Code is having problems',
    major_outage: 'Claude Code is down',
    under_maintenance: 'Claude Code is under maintenance',
};

/**
 * @param {object} json the status page's summary.json
 * @returns {{title: string, detail: string, since: Date|null}|null} what is
 *   wrong with Claude Code, or null when nothing is
 */
export function parseStatus(json) {
    const list = v => (Array.isArray(v) ? v : []);
    const affects = i => list(i?.components).some(c => c?.name === COMPONENT);
    const state = list(json?.components).find(c => c?.name === COMPONENT)?.status;
    if (state === 'under_maintenance') {
        const work = list(json.scheduled_maintenances).find(m => affects(m) && m.status !== 'completed');
        return problem(TITLES[state], work);
    }
    // Once a fix is only being watched, the service itself is back. If it
    // isn't, its own state still says so.
    const incident = list(json?.incidents).find(i => affects(i) && i.impact !== 'none' &&
        !['monitoring', 'resolved', 'postmortem'].includes(i.status));
    if (Object.hasOwn(TITLES, state ?? ''))
        return problem(TITLES[state], incident ?? list(json.incidents).find(affects));
    return incident ? problem(TITLES.degraded_performance, incident) : null;
}

function problem(title, incident) {
    const since = new Date(incident?.started_at ?? incident?.created_at ?? NaN);
    return {
        title,
        detail: typeof incident?.name === 'string' ? incident.name : '',
        since: Number.isNaN(since.getTime()) ? null : since,
    };
}
