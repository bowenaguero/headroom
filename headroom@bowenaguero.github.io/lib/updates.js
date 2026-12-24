// SPDX-License-Identifier: MIT
//
// Looks for a newer Headroom on GitHub and installs it. Only the preferences
// window uses this, and only when a button is pressed: nothing here runs in
// the background or inside GNOME Shell.
//
// The Release workflow publishes a release only once its zip is attached, so
// the latest release can always be installed. GNOME loads extension code once
// per login, so a new version starts running after the next one.

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Soup from 'gi://Soup?version=3.0';

Gio._promisify(Soup.Session.prototype, 'send_and_read_async');
Gio._promisify(Gio.Subprocess.prototype, 'communicate_utf8_async');

const UUID = 'headroom@bowenaguero.github.io';
const ASSET = `${UUID}.shell-extension.zip`;
const LATEST_RELEASE_URL = 'https://api.github.com/repos/bowenaguero/headroom/releases/latest';
const METADATA_URL = `https://raw.githubusercontent.com/bowenaguero/headroom/{tag}/${UUID}/metadata.json`;

export const RELEASES_PAGE = 'https://github.com/bowenaguero/headroom/releases/latest';

/**
 * Parses "1.2.3" or "v1.2.3" into numbers.
 *
 * @param {string} text a version or tag
 * @returns {number[]|null} null if it is anything else
 */
export function parseVersion(text) {
    const m = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(String(text ?? '').trim());
    return m ? m.slice(1).map(Number) : null;
}

/**
 * @param {string} candidate a version
 * @param {string} current the version to compare it with
 * @returns {boolean} whether candidate is the later one; false if either is not a version
 */
export function isNewer(candidate, current) {
    const a = parseVersion(candidate);
    const b = parseVersion(current);
    if (!a || !b)
        return false;
    const i = a.findIndex((n, k) => n !== b[k]);
    return i >= 0 && a[i] > b[i];
}

/**
 * Picks what the updater needs out of GitHub's description of a release.
 *
 * @param {object} json a release from GitHub's API
 * @returns {{tag: string, version: string, page: string, download: string, sha256: string}|null}
 *   null if it has no installable zip with a checksum
 */
export function parseRelease(json) {
    const version = parseVersion(json?.tag_name)?.join('.');
    const asset = Array.isArray(json?.assets) ? json.assets.find(a => a?.name === ASSET) : null;
    const sha256 = /^sha256:([0-9a-f]{64})$/i.exec(asset?.digest ?? '')?.[1].toLowerCase();
    if (!version || !asset?.browser_download_url || !sha256)
        return null;
    return {
        tag: json.tag_name,
        version,
        page: json.html_url ?? RELEASES_PAGE,
        download: asset.browser_download_url,
        sha256,
    };
}

/**
 * Whether the copy in `dir` is one the updater may replace: installed for this
 * user, and not a link to a source checkout.
 *
 * @param {Gio.File} dir the extension's folder
 * @returns {boolean}
 */
export function canReplace(dir) {
    const own = GLib.build_filenamev([GLib.get_user_data_dir(), 'gnome-shell', 'extensions', UUID]);
    return dir.get_path() === own && !GLib.file_test(own, GLib.FileTest.IS_SYMLINK);
}

/**
 * The version on disk, which is ahead of the running one after an update.
 *
 * @param {Gio.File} dir the extension's folder
 * @returns {string|null}
 */
export function installedVersion(dir) {
    try {
        const [, contents] = dir.get_child('metadata.json').load_contents(null);
        return JSON.parse(new TextDecoder().decode(contents))['version-name'] ?? null;
    } catch {
        return null;
    }
}

export class Updater {
    /**
     * @param {{version: string, shellVersion: string}} current the running Headroom and GNOME Shell versions
     * @param {{latestUrl?: string, metadataUrl?: string, installCommand?: string[]}} [overrides] for tests
     */
    constructor({version, shellVersion}, overrides = {}) {
        this._version = version;
        this._shellMajor = String(shellVersion).split('.')[0];
        this._latestUrl = overrides.latestUrl ?? LATEST_RELEASE_URL;
        this._metadataUrl = overrides.metadataUrl ?? METADATA_URL;
        this._installCommand = overrides.installCommand ?? ['gnome-extensions', 'install', '--force'];
        this._session = new Soup.Session({user_agent: `Headroom/${version}`, timeout: 30});
    }

    destroy() {
        this._session?.abort();
        this._session = null;
    }

    /**
     * Asks GitHub for the latest release.
     *
     * @param {Gio.Cancellable} [cancellable] cancels the request
     * @returns {Promise<ReturnType<typeof parseRelease>>} the release, or null when this version is current
     */
    async check(cancellable = null) {
        const json = await this._getJson(this._latestUrl, cancellable);
        if (parseVersion(json?.tag_name) && !isNewer(json.tag_name, this._version))
            return null;
        const release = parseRelease(json);
        if (!release)
            throw new Error('The latest release has no download Headroom can check.');

        // A release can drop an old GNOME version; installing it there would
        // leave no working Headroom.
        const metadata = await this._getJson(this._metadataUrl.replace('{tag}', release.tag), cancellable);
        if (!metadata?.['shell-version']?.includes(this._shellMajor))
            throw new Error(`Version ${release.version} doesn’t support GNOME ${this._shellMajor}.`);
        return release;
    }

    /**
     * Downloads a release, checks it and installs it over this one.
     *
     * @param {ReturnType<typeof parseRelease>} release from check()
     * @param {Gio.File} dir the extension's folder
     * @param {Gio.Cancellable} [cancellable] cancels the download, but not the install
     */
    async install(release, dir, cancellable = null) {
        const bytes = await this._get(release.download, cancellable);
        if (GLib.compute_checksum_for_bytes(GLib.ChecksumType.SHA256, bytes) !== release.sha256)
            throw new Error('The download didn’t match its checksum, so nothing was installed.');

        const tmp = Gio.File.new_for_path(GLib.dir_make_tmp('headroom-XXXXXX'));
        const zip = tmp.get_child(ASSET);
        try {
            zip.replace_contents(bytes.get_data(), null, false, Gio.FileCreateFlags.PRIVATE, null);
            await run([...this._installCommand, zip.get_path()]);
        } finally {
            if (zip.query_exists(null))
                zip.delete(null);
            tmp.delete(null);
        }

        // GNOME 45 does not compile extension schemas itself.
        const schemas = dir.get_child('schemas');
        if (schemas.query_exists(null) && !schemas.get_child('gschemas.compiled').query_exists(null))
            await run(['glib-compile-schemas', schemas.get_path()]);
    }

    async _getJson(url, cancellable) {
        const bytes = await this._get(url, cancellable, 'application/json');
        try {
            return JSON.parse(new TextDecoder().decode(bytes.get_data() ?? new Uint8Array()));
        } catch {
            throw new Error('GitHub returned a response that is not JSON.');
        }
    }

    async _get(url, cancellable, accept = null) {
        const message = Soup.Message.new('GET', url);
        if (!message)
            throw new Error(`Invalid URL: ${url}`);
        if (accept)
            message.get_request_headers().append('Accept', accept);
        const bytes = await this._session.send_and_read_async(message, GLib.PRIORITY_DEFAULT, cancellable);
        // status_code, not get_status(): see api.js.
        const status = message.status_code;
        if (status === 404)
            throw new Error('Couldn’t find a public release on GitHub.');
        if (status === 403 || status === 429)
            throw new Error('GitHub is limiting requests from your network. Try again in an hour.');
        if (status < 200 || status >= 300)
            throw new Error(`GitHub returned HTTP ${status}.`);
        return bytes;
    }
}

/**
 * Runs a command to its end.
 *
 * @param {string[]} argv the command
 */
async function run(argv) {
    const proc = Gio.Subprocess.new(argv, Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_MERGE);
    const [output] = await proc.communicate_utf8_async(null, null);
    if (!proc.get_successful())
        throw new Error(output?.trim() || `${argv[0]} failed.`);
}
