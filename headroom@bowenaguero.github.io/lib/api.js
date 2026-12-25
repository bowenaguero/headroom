// SPDX-License-Identifier: MIT
//
// Fetches usage from Anthropic. Two sign-in methods are supported:
//
//  * Claude Code: reads the OAuth access token that the `claude` CLI keeps in
//    ~/.claude/.credentials.json and calls the OAuth usage endpoint. The token
//    is only read, never refreshed, so the CLI's own login is left untouched.
//  * claude.ai session key: a `sessionKey` cookie the user pastes in the
//    preferences. It is kept in the GNOME keyring.

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Soup from 'gi://Soup?version=3.0';

import {parseCredentials, parseExtraUsage, parseUsage, pickOrganization} from './usage.js';
import {parseRetryAfter} from './polling.js';
import {lookupSessionKey} from './secret.js';
import {parseStatus} from './status.js';

Gio._promisify(Soup.Session.prototype, 'send_and_read_async');

const OAUTH_USAGE_URL = 'https://api.anthropic.com/api/oauth/usage';
const CLAUDE_AI_API = 'https://claude.ai/api';
const STATUS_URL = 'https://status.claude.com/api/v2/summary.json';
const USER_AGENT = 'Mozilla/5.0 (X11; Linux x86_64) Headroom/0.1';

function loadContents(file, cancellable) {
    return new Promise((resolve, reject) => {
        file.load_contents_async(cancellable, (f, res) => {
            try {
                const [, contents] = f.load_contents_finish(res);
                resolve(contents);
            } catch (e) {
                reject(e);
            }
        });
    });
}

export class UsageError extends Error {
    /**
     * @param {string} message message shown to the user
     * @param {{auth?: boolean}} [opts] auth is true when signing in again would fix it
     */
    constructor(message, {auth = false} = {}) {
        super(message);
        this.name = 'UsageError';
        this.auth = auth;
    }
}

export class UsageClient {
    /**
     * @param {Gio.Settings} settings extension settings
     * @param {{oauthUsageUrl?: string, claudeAiApi?: string, statusUrl?: string}} [endpoints] overrides, for tests
     */
    constructor(settings, endpoints = {}) {
        this._settings = settings;
        this._oauthUsageUrl = endpoints.oauthUsageUrl ?? OAUTH_USAGE_URL;
        this._claudeAiApi = endpoints.claudeAiApi ?? CLAUDE_AI_API;
        this._statusUrl = endpoints.statusUrl ?? STATUS_URL;
        this._session = new Soup.Session({user_agent: USER_AGENT, timeout: 30});
    }

    destroy() {
        this._session?.abort();
        this._session = null;
    }

    /**
     * Fetches and parses current usage.
     *
     * @param {Gio.Cancellable} [cancellable] cancels the request
     * @returns {Promise<{usage: ReturnType<typeof parseUsage>, source: string, plan: string|null}>}
     */
    async fetch(cancellable = null) {
        const source = this._settings.get_string('auth-source');

        if (source === 'claude-code')
            return this._fetchWithClaudeCode(cancellable);
        if (source === 'session-key')
            return this._fetchWithSessionKey(await this._requireSessionKey(), cancellable);

        // auto: prefer the Claude Code login, fall back to a saved session key.
        const credsFile = this._credentialsFile();
        if (credsFile.query_exists(null))
            return this._fetchWithClaudeCode(cancellable);
        let key = null;
        try {
            key = await lookupSessionKey(cancellable);
        } catch (e) {
            // No keyring running is the same as no key saved here.
            console.warn(`Headroom: could not read the keyring: ${e.message}`);
        }
        if (key)
            return this._fetchWithSessionKey(key, cancellable);
        throw new UsageError(
            'Log in to Claude Code on this computer, or add a claude.ai session key in Preferences.',
            {auth: true});
    }

    /**
     * Fetches problems with Claude Code from Claude's public status page. No
     * sign-in goes with the request.
     *
     * @param {Gio.Cancellable} [cancellable] cancels the request
     * @returns {Promise<ReturnType<typeof parseStatus>>}
     */
    async fetchStatus(cancellable = null) {
        return parseStatus(await this._getJson(this._statusUrl, {}, cancellable));
    }

    _credentialsFile() {
        let dir = this._settings.get_string('claude-config-dir').trim();
        if (!dir)
            dir = GLib.getenv('CLAUDE_CONFIG_DIR')?.split(',')[0].trim() || GLib.build_filenamev([GLib.get_home_dir(), '.claude']);
        else if (dir.startsWith('~/'))
            dir = GLib.build_filenamev([GLib.get_home_dir(), dir.slice(2)]);
        return Gio.File.new_for_path(GLib.build_filenamev([dir, '.credentials.json']));
    }

    async _fetchWithClaudeCode(cancellable) {
        const file = this._credentialsFile();
        let contents;
        try {
            contents = await loadContents(file, cancellable);
        } catch (e) {
            if (e.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.NOT_FOUND)) {
                throw new UsageError(
                    `No Claude Code login found at ${file.get_path()}. Run \`claude\` and log in.`,
                    {auth: true});
            }
            throw e;
        }

        const creds = parseCredentials(new TextDecoder().decode(contents));
        if (creds.expired) {
            throw new UsageError(
                'Your Claude Code login has expired. Run `claude` once to refresh it.',
                {auth: true});
        }

        const json = await this._getJson(this._oauthUsageUrl, {
            'Authorization': `Bearer ${creds.accessToken}`,
            'anthropic-beta': 'oauth-2025-04-20',
        }, cancellable);
        return {usage: parseUsage(json), source: 'Claude Code', plan: creds.plan};
    }

    async _requireSessionKey() {
        let key;
        try {
            key = await lookupSessionKey(null);
        } catch (e) {
            throw new UsageError(`Couldn’t open your keyring to read the session key (${e.message}).`, {auth: true});
        }
        if (!key) {
            throw new UsageError(
                'No claude.ai session key saved. Add one in Headroom’s preferences.',
                {auth: true});
        }
        return key;
    }

    async _fetchWithSessionKey(sessionKey, cancellable) {
        const headers = {
            'Cookie': `sessionKey=${sessionKey}`,
            'Referer': 'https://claude.ai',
            'Origin': 'https://claude.ai',
        };

        let orgId = this._settings.get_string('organization-id');
        if (!orgId) {
            const orgs = await this._getJson(`${this._claudeAiApi}/organizations`, headers, cancellable);
            const org = pickOrganization(orgs);
            if (!org)
                throw new UsageError('This claude.ai account has no organizations.', {auth: true});
            orgId = org.uuid;
            this._settings.set_string('organization-id', orgId);
        }

        const base = `${this._claudeAiApi}/organizations/${encodeURIComponent(orgId)}`;
        let json;
        try {
            json = await this._getJson(`${base}/usage`, headers, cancellable);
        } catch (e) {
            // A stale organization id (e.g. after switching accounts) gives
            // 403/404; forget it so the next refresh picks one again.
            if (e instanceof UsageError && e.status && [403, 404].includes(e.status))
                this._settings.set_string('organization-id', '');
            throw e;
        }
        const usage = parseUsage(json);

        if (!usage.extra) {
            try {
                const spend = await this._getJson(`${base}/overage_spend_limit`, headers, cancellable);
                usage.extra = parseExtraUsage(spend);
            } catch (e) {
                // Extra usage is optional: many plans do not have it.
                if (e?.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED))
                    throw e;
            }
        }

        return {usage, source: 'claude.ai', plan: null};
    }

    async _getJson(url, headers, cancellable) {
        const message = Soup.Message.new('GET', url);
        if (!message)
            throw new UsageError(`Invalid URL: ${url}`);
        const reqHeaders = message.get_request_headers();
        reqHeaders.append('Accept', 'application/json');
        for (const [name, value] of Object.entries(headers))
            reqHeaders.append(name, value);

        const bytes = await this._session.send_and_read_async(
            message, GLib.PRIORITY_DEFAULT, cancellable);
        // status_code, not get_status(): GJS throws converting codes that the
        // Soup.Status enum lacks, such as 429.
        const status = message.status_code;

        if (status === Soup.Status.UNAUTHORIZED || status === Soup.Status.FORBIDDEN) {
            const err = new UsageError(
                'Claude rejected the credentials. Sign in again and retry.', {auth: true});
            err.status = status;
            throw err;
        }
        if (status === 429) {
            const err = new UsageError('Rate limited by Claude. Headroom will retry later.');
            err.status = status;
            err.retryAfter = parseRetryAfter(message.get_response_headers().get_one('Retry-After'));
            throw err;
        }
        if (status < 200 || status >= 300) {
            const err = new UsageError(`Claude returned HTTP ${status}.`);
            err.status = status;
            throw err;
        }

        const text = new TextDecoder().decode(bytes.get_data() ?? new Uint8Array());
        try {
            return JSON.parse(text);
        } catch {
            throw new UsageError('Claude returned a response that is not JSON.');
        }
    }
}
