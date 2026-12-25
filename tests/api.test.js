// SPDX-License-Identifier: MIT
// Exercises UsageClient against a local fake server.
// Run with: gjs -m tests/api.test.js

import GLib from 'gi://GLib';
import Soup from 'gi://Soup?version=3.0';
import System from 'system';

import {UsageClient} from '../headroom@bowenaguero.github.io/lib/api.js';

class FakeSettings {
    constructor(values) {
        this.values = {...values};
    }

    get_string(k) {
        return this.values[k] ?? '';
    }

    set_string(k, v) {
        this.values[k] = v;
    }

    get_uint(k) {
        return this.values[k] ?? 0;
    }
}

const requests = [];
let usageStatus = 200;

const server = new Soup.Server();
server.add_handler(null, (_srv, msg, path) => {
    const h = msg.get_request_headers();
    requests.push({path, auth: h.get_one('Authorization'), cookie: h.get_one('Cookie'), beta: h.get_one('anthropic-beta')});
    let body = '{}';
    let status = 200;
    if (path === '/oauth/usage') {
        status = usageStatus;
        body = JSON.stringify({
            five_hour: {utilization: 64, resets_at: '2030-01-01T00:00:00Z'},
            seven_day: {utilization: 20, resets_at: '2030-01-03T00:00:00Z'},
            extra_usage: {is_enabled: true, used_credits: 250, monthly_limit: 1000, currency: 'USD'},
        });
    } else if (path === '/api/organizations') {
        body = JSON.stringify([{uuid: 'org-api', capabilities: ['api']}, {uuid: 'org-chat', capabilities: ['chat']}]);
    } else if (path === '/api/organizations/org-chat/usage') {
        body = JSON.stringify({five_hour: null, seven_day: {utilization: '55'}});
    } else if (path === '/api/organizations/org-chat/overage_spend_limit') {
        body = JSON.stringify({is_enabled: true, used_credits: 99, monthly_credit_limit: 2000, currency: 'EUR'});
    } else if (path === '/status') {
        body = JSON.stringify({components: [{name: 'Claude Code', status: 'major_outage'}], incidents: []});
    } else {
        status = 404;
    }
    if (status === 429)
        msg.get_response_headers().append('Retry-After', '120');
    msg.set_status(status, null);
    msg.set_response('application/json', Soup.MemoryUse.COPY, new TextEncoder().encode(body));
});
server.listen_local(0, Soup.ServerListenOptions.IPV4_ONLY);
const port = GLib.Uri.parse(server.get_uris()[0].to_string(), GLib.UriFlags.NONE).get_port();
const base = `http://127.0.0.1:${port}`;

const tmp = GLib.dir_make_tmp('headroom-XXXXXX');
const writeCreds = obj => GLib.file_set_contents(`${tmp}/.credentials.json`, JSON.stringify(obj));

let failures = 0;
async function test(name, fn) {
    try {
        await fn();
        print(`ok - ${name}`);
    } catch (e) {
        failures++;
        print(`not ok - ${name}\n  ${e.message}\n${e.stack}`);
    }
}
function assert(cond, msg) {
    if (!cond)
        throw new Error(msg);
}

const endpoints = {oauthUsageUrl: `${base}/oauth/usage`, claudeAiApi: `${base}/api`, statusUrl: `${base}/status`};

async function main() {
    await test('Claude Code login: sends bearer token and parses usage', async () => {
        writeCreds({claudeAiOauth: {accessToken: 'tok-123', expiresAt: Date.now() + 3600e3, subscriptionType: 'pro'}});
        const client = new UsageClient(new FakeSettings({'auth-source': 'claude-code', 'claude-config-dir': tmp}), endpoints);
        const r = await client.fetch();
        const req = requests.at(-1);
        assert(req.auth === 'Bearer tok-123', `auth header ${req.auth}`);
        assert(req.beta === 'oauth-2025-04-20', `beta header ${req.beta}`);
        assert(r.usage.session.percent === 64, 'session percent');
        assert(r.usage.extra.used === 2.5 && r.usage.extra.limit === 10, 'extra usage');
        assert(r.plan === 'pro' && r.source === 'Claude Code', 'plan/source');
    });

    await test('status: read without any login', async () => {
        const client = new UsageClient(new FakeSettings({}), endpoints);
        const status = await client.fetchStatus(null);
        const req = requests.at(-1);
        assert(status.title === 'Claude Code is down', `title ${status.title}`);
        assert(!req.auth && !req.cookie, 'no login sent');
    });

    await test('Claude Code login: expired token is an auth error, no request sent', async () => {
        writeCreds({claudeAiOauth: {accessToken: 'old', expiresAt: Date.now() - 1000}});
        const before = requests.length;
        const client = new UsageClient(new FakeSettings({'auth-source': 'claude-code', 'claude-config-dir': tmp}), endpoints);
        try {
            await client.fetch();
            throw new Error('expected failure');
        } catch (e) {
            assert(e.name === 'UsageError' && e.auth, `got ${e}`);
        }
        assert(requests.length === before, 'no request should be sent');
    });

    await test('Claude Code login: missing file is a clear auth error', async () => {
        const client = new UsageClient(new FakeSettings({'auth-source': 'claude-code', 'claude-config-dir': `${tmp}/nope`}), endpoints);
        try {
            await client.fetch();
            throw new Error('expected failure');
        } catch (e) {
            assert(e.name === 'UsageError' && e.auth && /No Claude Code login/.test(e.message), `got ${e}`);
        }
    });

    await test('401 from the API becomes an auth error', async () => {
        writeCreds({claudeAiOauth: {accessToken: 'tok', expiresAt: Date.now() + 3600e3}});
        usageStatus = 401;
        const client = new UsageClient(new FakeSettings({'auth-source': 'claude-code', 'claude-config-dir': tmp}), endpoints);
        try {
            await client.fetch();
            throw new Error('expected failure');
        } catch (e) {
            assert(e.name === 'UsageError' && e.auth && e.status === 401, `got ${e}`);
        } finally {
            usageStatus = 200;
        }
    });

    await test('429 from the API is a rate limit that carries Retry-After', async () => {
        writeCreds({claudeAiOauth: {accessToken: 'tok', expiresAt: Date.now() + 3600e3}});
        usageStatus = 429;
        const client = new UsageClient(new FakeSettings({'auth-source': 'claude-code', 'claude-config-dir': tmp}), endpoints);
        try {
            await client.fetch();
            throw new Error('expected failure');
        } catch (e) {
            assert(e.name === 'UsageError' && !e.auth && e.status === 429, `got ${e}`);
            assert(e.retryAfter === 120, `retryAfter ${e.retryAfter}`);
        } finally {
            usageStatus = 200;
        }
    });

    await test('session key: picks the chat org, caches it, reads usage and spend', async () => {
        const settings = new FakeSettings({'auth-source': 'session-key'});
        const client = new UsageClient(settings, endpoints);
        const r = await client._fetchWithSessionKey('sk-ant-test', null);
        assert(settings.get_string('organization-id') === 'org-chat', 'org cached');
        assert(requests.some(q => q.cookie === 'sessionKey=sk-ant-test'), 'cookie sent');
        assert(r.usage.session === null && r.usage.weekly.percent === 55, 'weekly only');
        assert(r.usage.extra.currency === 'EUR' && r.usage.extra.used === 0.99, 'spend');
    });

    await test('session key: stale org id is cleared on 404', async () => {
        const settings = new FakeSettings({'auth-source': 'session-key', 'organization-id': 'gone'});
        const client = new UsageClient(settings, endpoints);
        try {
            await client._fetchWithSessionKey('sk-ant-test', null);
            throw new Error('expected failure');
        } catch (e) {
            assert(e.status === 404, `got ${e}`);
        }
        assert(settings.get_string('organization-id') === '', 'org id cleared');
    });
}

// gjs runs the main loop while a top-level await is pending.
await main();
GLib.spawn_command_line_sync(`rm -rf ${tmp}`);
print(failures ? `\n${failures} failed` : '\nall passed');
System.exit(failures ? 1 : 0);
