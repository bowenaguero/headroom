# Installing Headroom

Headroom runs on GNOME 45, 46, 47, 48 and 49.

## One-line install

```bash
curl -fsSL https://raw.githubusercontent.com/bowenaguero/headroom/main/scripts/install.sh | bash
```

The script downloads the latest release, installs it for your user, and enables it. GNOME only loads new extensions at login, so log out and back in if the ring doesn't appear in your top bar right away.

Run the same command again to update.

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

1. Bump `version-name` in `headroom@bowenaguero.github.io/metadata.json`, add a `## [x.y.z]` section to `CHANGELOG.md` if you keep one, and merge it to `main`.
2. Create the release, either way:
   - On GitHub: **Releases → Draft a new release**, type a new tag such as `v0.3.0` targeting `main`, and publish.
   - From a terminal: `git tag v0.3.0 && git push origin v0.3.0`.
3. The Release workflow checks the tag, runs the full CI pipeline (including GNOME Shell smoke tests on every supported version), and attaches the zip, `SHA256SUMS` and a provenance attestation to the release.
4. Upload the same zip at https://extensions.gnome.org/upload/, or turn on the automatic upload described in [docs/ci.md](ci.md#uploading-to-extensionsgnomeorg).

The whole pipeline is described in [docs/ci.md](ci.md).
