# CI and releases

Headroom's pipeline lives in `.github/workflows`. This page explains what runs, when, and how to make a release.

## On every pull request

The **CI** workflow (`ci.yml`) runs these jobs in parallel:

| Job | What it checks |
| --- | --- |
| Lint | ESLint on all JavaScript, ShellCheck on the scripts, actionlint and zizmor on the workflows themselves. |
| Metadata and schema | `metadata.json` is valid and acceptable to extensions.gnome.org (uuid matches the folder, `shell-version` entries are GNOME 45 or later, `version-name` format), the settings schema compiles with `--strict` and matches `settings-schema`. It also builds the GNOME test matrix from `shell-version`. |
| Package | Builds the zip twice and fails if the bytes differ (builds are reproducible), then checks the zip holds only the expected files, every relative `import` resolves inside it, and it is under the size limit. The zip is uploaded as the `extension-zip` artifact. |
| GNOME 45 … 49 | One job per version in `shell-version`, each in a container of a distribution that ships exactly that GNOME. Runs the unit and HTTP client tests with that GJS, then the smoke test below. |
| CI passed | A single summary check that is green only when all of the above are. Require this one in branch protection. |

### The GNOME Shell smoke test

`scripts/ci/gnome-smoke-test.sh` boots a real GNOME Shell with `--headless --virtual-monitor`, installs the packed zip with the project's own `scripts/install.sh`, and then, over D-Bus:

1. waits for the shell to enable the extension,
2. disables it and enables it again (catches cleanup bugs in `disable()`),
3. opens the preferences window,
4. disables it once more,

and fails on any error state, any JS error or GJS critical message, or any log line that mentions the extension's files. It also checks that the container really runs the GNOME version the job is named for.

To run it on your machine with Docker or Podman:

```bash
make pack
docker run --rm -v "$PWD:/src" -w /src ubuntu:24.04 \
  bash -c 'scripts/ci/install-test-deps.sh && make test && scripts/ci/gnome-smoke-test.sh dist/*.zip 46'
```

### Which image tests which GNOME

`.github/gnome-versions.json` maps each GNOME major version to a container image. If you add a version to `shell-version` without an entry there, CI fails and tells you. End-of-life Fedora releases are fetched from the Fedora archive automatically, so old versions stay testable.

| GNOME | Image |
| --- | --- |
| 45 | fedora:39 |
| 46 | ubuntu:24.04 |
| 47 | fedora:41 |
| 48 | debian:13 |
| 49 | fedora:43 |
| 50 | ubuntu:26.04 (ready for when 50 is declared) |

### Canary

On pushes to `main`, the weekly scheduled run and manual runs, a **Canary** job runs the same tests on `fedora:latest`, even if its GNOME version isn't declared yet. It never blocks anything; when it passes on a new GNOME, the job's notice tells you it's probably safe to add that version to `shell-version`.

## Releases

The **Release** workflow (`release.yml`) runs when a tag like `v0.3.0` is pushed, or when a release with such a tag is published from the GitHub web UI (Releases → Draft a new release, targeting `main`):

1. **Check the tag**: the tag must equal `v` + `version-name` in `metadata.json`, and the tagged commit must be on `main`.
2. **CI**: the full CI workflow above runs against the tagged commit.
3. **Publish**: takes the exact zip CI tested (not a rebuild), writes `SHA256SUMS`, attests build provenance (public repositories only), and creates the GitHub release, or attaches the files to it if you drafted it on GitHub (your notes are kept). The release notes are the matching `## [x.y.z]` section of `CHANGELOG.md` when there is one, followed by GitHub's generated notes grouped by pull request label (`.github/release.yml`).
4. **Upload to extensions.gnome.org** (optional, below).

Users can check a download with:

```bash
sha256sum -c SHA256SUMS
gh attestation verify headroom@bowenaguero.github.io.shell-extension.zip --repo bowenaguero/headroom
```

The publish job runs in a `release` environment. Add yourself as a required reviewer on it (Settings → Environments → release) if you want to approve each release before it goes out.

### Uploading to extensions.gnome.org

By default you upload the release zip by hand at https://extensions.gnome.org/upload/. To have the workflow do it with `gnome-extensions upload` (GNOME 49 and later):

1. Create an environment named `extensions-gnome-org` (Settings → Environments). Add yourself as a required reviewer so nothing is submitted without you.
2. Add the secrets `EGO_USERNAME` and `EGO_PASSWORD` to that environment.
3. Add the repository variable `EGO_UPLOAD` with the value `true` (Settings → Secrets and variables → Actions → Variables).

Each release then submits the zip for review on extensions.gnome.org, accepting its terms of service on your behalf.

## Security and upkeep

- Every action is pinned to a full commit SHA, with the version in a comment. Dependabot (`.github/dependabot.yml`) proposes weekly grouped updates for actions, npm (ESLint) and the Python lint tools, after a 7-day cooldown.
- Workflows default to read-only tokens. Only the publish job can write (to create the release) and mint an OIDC token (for the attestation). Checkouts don't keep credentials.
- The extensions.gnome.org upload job uses a digest-pinned image, because it handles a password.
- zizmor audits the workflows on every pull request; its exceptions, with reasons, are in `.github/zizmor.yml`.
- Pull request runs cancel when you push again; runs on `main` and tags never cancel.

## Recommended repository settings

Rulesets for private repositories need a paid plan, so set these up once the repository is public.

**Branch ruleset for `main`**

- Require a pull request before merging, with conversation resolution.
- Require status checks to pass: **CI passed** (from the CI workflow). Require branches to be up to date.
- Block force pushes and deletions.
- Require linear history (squash merges) if you prefer a clean history.
- Optionally require signed commits.

**Tag ruleset for `v*`**

- Restrict creation, update and deletion to administrators, so only you can trigger a release and published tags can't be moved.

**Actions settings**

- Settings → Actions → General: allow only actions from GitHub and verified creators (or select actions), require approval for workflows from first-time outside contributors, and keep the default workflow token permission at read-only.
- Settings → Code security: turn on Dependabot alerts, secret scanning and push protection.
