// SPDX-License-Identifier: MIT
// Exercises the updater against a local fake GitHub.
// Run with: gjs -m tests/updates.test.js

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Soup from 'gi://Soup?version=3.0';
import System from 'system';

import {Updater, canReplace, installedVersion, isNewer, parseRelease, parseVersion} from '../headroom@bowenaguero.github.io/lib/updates.js';

const ASSET = 'headroom@bowenaguero.github.io.shell-extension.zip';
const ZIP = new TextEncoder().encode('not really a zip');
const SHA = GLib.compute_checksum_for_data(GLib.ChecksumType.SHA256, ZIP);

let base = '';
let status = 200;
let shells = ['46', '47'];
let digest = `sha256:${SHA}`;
const releaseJson = () => ({
    tag_name: 'v0.10.0',
    html_url: 'https://example.com/v0.10.0',
    assets: [{name: 'SHA256SUMS'}, {name: ASSET, digest, browser_download_url: `${base}/zip`}],
});

const paths = [];
const server = new Soup.Server();
server.add_handler(null, (_srv, msg, path) => {
    paths.push(path);
    const bodies = {'/latest': JSON.stringify(releaseJson()), '/v0.10.0/metadata.json': JSON.stringify({'shell-version': shells})};
    const body = path === '/zip' ? ZIP : new TextEncoder().encode(bodies[path] ?? '');
    msg.set_status(path === '/zip' || bodies[path] ? status : 404, null);
    msg.set_response('application/octet-stream', Soup.MemoryUse.COPY, body);
});
server.listen_local(0, Soup.ServerListenOptions.IPV4_ONLY);
base = server.get_uris()[0].to_string().replace(/\/$/, '');

const tmp = GLib.dir_make_tmp('headroom-XXXXXX');
const dir = Gio.File.new_for_path(tmp);
const updater = (version, installCommand) => new Updater({version, shellVersion: '46.2'},
    {latestUrl: `${base}/latest`, metadataUrl: `${base}/{tag}/metadata.json`, installCommand});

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
async function rejects(promise, pattern) {
    try {
        await promise;
    } catch (e) {
        assert(pattern.test(e.message), `unexpected error: ${e.message}`);
        return;
    }
    throw new Error('expected failure');
}

await test('versions compare as numbers, not text', () => {
    assert(parseVersion('v1.2.3').join() === '1,2,3', 'tag');
    assert(parseVersion('1.2') === null && parseVersion('v1.2.3-rc1') === null && parseVersion(undefined) === null, 'not versions');
    assert(isNewer('0.10.0', '0.9.9') && isNewer('1.0.0', '0.99.0') && isNewer('v0.3.1', '0.3.0'), 'newer');
    assert(!isNewer('0.3.0', '0.3.0') && !isNewer('0.9.0', '0.10.0') && !isNewer(null, '0.3.0'), 'not newer');
});

await test('a release without the zip or its checksum is refused', () => {
    assert(parseRelease(releaseJson()).sha256 === SHA, 'good release');
    assert(parseRelease({...releaseJson(), assets: []}) === null, 'no zip');
    assert(parseRelease({tag_name: 'v0.10.0', assets: [{name: ASSET, browser_download_url: 'x', digest: null}]}) === null, 'no digest');
    assert(parseRelease(null) === null, 'nothing');
});

await test('check finds a newer release', async () => {
    const r = await updater('0.9.0').check();
    assert(r.version === '0.10.0' && r.download === `${base}/zip`, JSON.stringify(r));
});

await test('check returns null when up to date or ahead, with one request', async () => {
    paths.length = 0;
    assert(await updater('0.10.0').check() === null, 'same');
    assert(await updater('0.11.0').check() === null, 'ahead');
    assert(paths.join() === '/latest,/latest', paths.join());
});

await test('check refuses a release that drops this GNOME version', async () => {
    shells = ['47', '48'];
    await rejects(updater('0.9.0').check(), /doesn’t support GNOME 46/);
    shells = ['46', '47'];
});

await test('HTTP errors read as sentences', async () => {
    status = 404;
    await rejects(updater('0.9.0').check(), /Couldn’t find a public release/);
    status = 403;
    await rejects(updater('0.9.0').check(), /limiting requests/);
    status = 500;
    await rejects(updater('0.9.0').check(), /HTTP 500/);
    status = 200;
});

await test('install hands the checked zip to the installer', async () => {
    const out = `${tmp}/installed`;
    const u = updater('0.9.0', ['sh', '-c', `cp "$0" ${out}`]);
    await u.install(await u.check(), dir);
    assert(new TextDecoder().decode(GLib.file_get_contents(out)[1]) === 'not really a zip', 'contents');
});

await test('install stops at a checksum mismatch', async () => {
    digest = `sha256:${'0'.repeat(64)}`;
    const out = `${tmp}/bad`;
    const u = updater('0.9.0', ['sh', '-c', `cp "$0" ${out}`]);
    await rejects(u.install(await u.check(), dir), /checksum/);
    assert(!GLib.file_test(out, GLib.FileTest.EXISTS), 'nothing installed');
    digest = `sha256:${SHA}`;
});

await test('install reports what the installer said', async () => {
    const u = updater('0.9.0', ['sh', '-c', 'echo no room >&2; exit 1']);
    await rejects(u.install(await u.check(), dir), /^no room$/);
});

await test('only a copy in the user’s extensions folder can be replaced', () => {
    assert(!canReplace(dir), 'elsewhere');
    assert(!canReplace(Gio.File.new_for_path('/usr/share/gnome-shell/extensions/headroom@bowenaguero.github.io')), 'system');
});

await test('installedVersion reads the copy on disk', () => {
    assert(installedVersion(dir) === null, 'missing');
    GLib.file_set_contents(`${tmp}/metadata.json`, '{"version-name": "0.4.0"}');
    assert(installedVersion(dir) === '0.4.0', 'read');
});

GLib.spawn_command_line_sync(`rm -rf ${tmp}`);
print(failures ? `\n${failures} failed` : '\nall passed');
System.exit(failures ? 1 : 0);
