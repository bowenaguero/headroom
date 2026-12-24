# Installing Headroom

Headroom runs on GNOME 45, 46, 47, 48 and 49.

## One-line install

```bash
curl -fsSL https://raw.githubusercontent.com/bowenaguero/headroom/main/scripts/install.sh | bash
```

The script downloads the latest release, installs it for your user, and enables it. GNOME only loads new extensions at login, so log out and back in if the ring doesn't appear in your top bar right away.

Run the same command again to update, or see below.

## Updating

Open **Preferences → General → About**, press **Check for updates**, then **Update**. Headroom downloads the latest release from GitHub, checks it against the SHA-256 checksum GitHub lists for it, and installs it with `gnome-extensions install`. GNOME loads extension code once per login, so log out and back in to start using the new version. Until then the menu and the preferences keep showing the version that is running.

Headroom never checks for updates on its own. The button only replaces a copy installed for your user: for a system-wide copy or a `make link` checkout it tells you about the new version, and you update it the way you installed it.

## From a release zip

1. Download `headroom@bowenaguero.github.io.shell-extension.zip` from the [latest release](https://github.com/bowenaguero/headroom/releases/latest).
2. Install it:

   ```bash
   gnome-extensions install --force headroom@bowenaguero.github.io.shell-extension.zip
   ```

3. Log out and back in, then enable it:

   ```bash
   gnome-extensions enable headroom@bowenaguero.github.io
   ```

   or turn it on in the Extensions app.

## From source

```bash
git clone https://github.com/bowenaguero/headroom.git
cd headroom
make install
```

## Uninstall

```bash
gnome-extensions uninstall headroom@bowenaguero.github.io
```

## Making a release (maintainers)

Releases are automated with [release-please](https://github.com/googleapis/release-please), driven by [Conventional Commit](https://www.conventionalcommits.org/) messages on `main` (see [CONTRIBUTING.md](../CONTRIBUTING.md)).

1. Merge pull requests as usual. After each merge, release-please opens or updates a pull request titled `chore: release x.y.z`, which bumps `version-name` in `metadata.json` and adds the `CHANGELOG.md` entry. Edit the changelog in that pull request if you want different wording.
2. Merge the release pull request when you want to ship. release-please creates a draft GitHub release.
3. The Release workflow then runs the full CI pipeline (including GNOME Shell smoke tests on every supported version), attaches the zip, `SHA256SUMS` and a provenance attestation, and only then publishes the release and creates the `vx.y.z` tag.
4. Upload the same zip at https://extensions.gnome.org/upload/, or turn on the automatic upload described in [docs/ci.md](ci.md#uploading-to-extensionsgnomeorg).

Don't publish releases from the GitHub web UI: they go live before the zip is attached, and the installer fails until it is. Pushing a tag by hand (`git tag v0.4.0 && git push origin v0.4.0`, after bumping `version-name`) still works as a fallback.

The whole pipeline is described in [docs/ci.md](ci.md).
