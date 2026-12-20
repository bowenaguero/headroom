<div align="center">

<img src="docs/logo.svg" alt="" width="104" height="104">

# Headroom

**Your Claude usage limits, always one glance away in the GNOME top bar.**

See how much of your session and weekly limits you have left, when they reset,<br>
and get a heads-up before you run out.

[![Latest release](https://img.shields.io/github/v/release/bowenaguero/headroom?label=release&color=26a269)](https://github.com/bowenaguero/headroom/releases/latest)
[![GNOME Shell 45–49](https://img.shields.io/badge/GNOME%20Shell-45%E2%80%9349-4a86cf?logo=gnome&logoColor=white)](#install)
[![License: MIT](https://img.shields.io/badge/license-MIT-2ec27e)](LICENSE)
[![CI](https://github.com/bowenaguero/headroom/actions/workflows/ci.yml/badge.svg)](https://github.com/bowenaguero/headroom/actions/workflows/ci.yml)

<br>

<img src="docs/menu.png" alt="Headroom's menu open from the top bar: a ring showing the current session at 78% used, resetting in 1 hour 30 minutes, a warning that it runs out in about 59 minutes at this pace, then weekly limits for all models, Fable and Opus, and extra usage spend this month" width="420">

<br>

**Install in one line**

</div>

```bash
curl -fsSL https://raw.githubusercontent.com/bowenaguero/headroom/main/scripts/install.sh | bash
```

<div align="center">

<sub>Works on GNOME 45 to 49. Signed in to Claude Code? There's nothing else to set up.<br>
Prefer a zip or building from source? See <a href="#install">all install options</a>.</sub>

<br>

[Features](#features) · [Install](#install) · [Sign in](#sign-in) · [Preferences](#preferences) · [FAQ](#faq) · [Contributing](#contributing)

</div>

<br>

## Why Headroom

Claude plans meter your usage in rolling windows: a 5-hour session, a weekly limit, and on some plans a separate weekly limit per model. Checking them means leaving your work for a browser tab.

Headroom keeps the number you care about in the top bar, works out whether you'll run out before the window resets, and warns you before you hit the ceiling. A limit never takes you by surprise.

<table>
<tr>
<td width="33%" align="center" valign="top">

**1. Install**<br>
<sub>Run the one-liner above. It downloads the latest release and turns it on.</sub>

</td>
<td width="33%" align="center" valign="top">

**2. Sign in**<br>
<sub>Nothing to do if you use Claude Code. Otherwise, paste a claude.ai session key.</sub>

</td>
<td width="33%" align="center" valign="top">

**3. Glance**<br>
<sub>Watch the ring in your top bar. Click it for every limit, reset and forecast.</sub>

</td>
</tr>
</table>

## Features

<table>
<tr>
<td width="50%" valign="top">

**A ring in the top bar**<br>
Your current session usage (or weekly usage on plans without a 5-hour window) as a ring and a percentage that warm up in color as you get closer to the limit.

</td>
<td width="50%" valign="top">

**Every limit in one menu**<br>
A large ring for the current session, then bars for the weekly limit, each per-model weekly limit your plan has, and extra usage spend this month.

</td>
</tr>
<tr>
<td valign="top">

**Pace forecast**<br>
Headroom tells you if you're on pace to last, or when you'll run out at your current pace, like *Runs out in ~59m at this pace*. A tick on each bar shows how far through the window you are.

</td>
<td valign="top">

**Reset countdowns**<br>
Every window shows when it resets, like *Resets in 1h 30m* or *Resets Wed 23:45*.

</td>
</tr>
<tr>
<td valign="top">

**Alerts before you run out**<br>
Desktop notifications at 75%, 90% and 95%, or at the thresholds you choose. Each one fires once per climb.

</td>
<td valign="top">

**Zero-setup sign-in**<br>
Picks up your Claude Code login automatically, or uses a claude.ai session key kept safely in your GNOME keyring.

</td>
</tr>
<tr>
<td valign="top">

**Used or remaining**<br>
Show how much you've used, or flip it around and show the headroom you have left.

</td>
<td valign="top">

**Private by design**<br>
Talks only to Anthropic, over HTTPS. No telemetry, no analytics, no third parties.

</td>
</tr>
</table>

## Install

You need **GNOME Shell 45 to 49** (Wayland or X11) and a **Claude plan with usage limits**, such as Pro or Max. libsoup 3 and libsecret, which Headroom also uses, ship with GNOME on almost every distribution.

### One-line install <sub><sup>recommended</sup></sub>

```bash
curl -fsSL https://raw.githubusercontent.com/bowenaguero/headroom/main/scripts/install.sh | bash
```

The [install script](scripts/install.sh) checks your GNOME version, downloads the [latest release](https://github.com/bowenaguero/headroom/releases/latest), installs it for your user, and turns it on. Nothing is installed system-wide, and it never asks for `sudo`.

> [!TIP]
> GNOME only loads new extensions at login. If the ring doesn't appear in your top bar right away, log out and back in.

**To update,** run the same command again.

<details>
<summary><b>Install from a release zip</b></summary>

<br>

1. Download `headroom@bowenaguero.github.io.shell-extension.zip` from the [latest release](https://github.com/bowenaguero/headroom/releases/latest).
2. Install it and turn it on:

   ```bash
   gnome-extensions install --force headroom@bowenaguero.github.io.shell-extension.zip
   gnome-extensions enable headroom@bowenaguero.github.io
   ```

3. Log out and back in. You can also turn it on in the **Extensions** app.

</details>

<details>
<summary><b>Install from source</b></summary>

<br>

```bash
git clone https://github.com/bowenaguero/headroom.git
cd headroom
make install
```

To update, run `git pull` and `make install` again, then log out and back in.

</details>

<details>
<summary><b>Uninstall</b></summary>

<br>

```bash
gnome-extensions uninstall headroom@bowenaguero.github.io
```

</details>

More install details are in [docs/install.md](docs/install.md).

## Sign in

If you use Claude Code, there's nothing to do. Headroom finds your login on its own.

| You have | What to do |
|---|---|
| **Claude Code**, logged in | Nothing. Headroom reads your login from `~/.claude/.credentials.json`. |
| **A claude.ai account** | Paste your session key in **Preferences → Account**. |

By default Headroom uses your Claude Code login when there is one and falls back to the session key otherwise. You can pin either one in the preferences.

<p align="center"><img src="docs/signin.png" alt="Headroom's menu when not signed in, asking you to log in to Claude Code or add a claude.ai session key, with an Open Preferences button" width="360"></p>

If Headroom can't find a login, its menu tells you so, with a button that opens the preferences.

<details>
<summary><b>Using your Claude Code login</b></summary>

<br>

Headroom only *reads* the access token. It never refreshes or rewrites it, so your Claude Code login is left exactly as it was.

When the token expires, Headroom says so in its menu. Run `claude` once in a terminal, and Headroom picks up the fresh login on its next refresh.

If your Claude Code config lives somewhere other than `~/.claude`, set the folder in **Preferences → Account**, or set the `CLAUDE_CONFIG_DIR` environment variable.

</details>

<details>
<summary><b>Using a claude.ai session key</b></summary>

<br>

1. Sign in at [claude.ai](https://claude.ai) in your browser.
2. Open the developer tools (<kbd>F12</kbd>) and find the cookies for `claude.ai`:
   - **Firefox:** Storage → Cookies
   - **Chrome and Chromium:** Application → Cookies
3. Copy the value of the `sessionKey` cookie. It starts with `sk-ant-`.
4. Open Headroom's preferences, go to **Account**, and paste it in.

The key goes straight into your GNOME keyring through libsecret and is never written to a plain file. Headroom picks your organization automatically.

Treat the session key like a password: anyone who has it can use your claude.ai account.

</details>

## Preferences

Open the preferences from the gear button at the top of Headroom's menu, from the **Extensions** app, or with:

```bash
gnome-extensions prefs headroom@bowenaguero.github.io
```

| Setting | Default | What it does |
|---|---|---|
| Sign in with | Automatic | Claude Code login, claude.ai session key, or whichever is available |
| Claude Code folder | `~/.claude` | Where to look for the Claude Code login |
| Top bar shows | Ring and percentage | Ring and percentage, percentage only, or ring only |
| Show what is left | Off | Show remaining headroom instead of usage |
| Color by usage | On | Change the ring's color as usage rises |
| Per-model limits | On | Show per-model weekly limits in the menu |
| Refresh every | 300 seconds | Anywhere from 60 seconds to an hour |
| Usage alerts | On, at 75, 90 and 95% | Notify when the session or weekly limit crosses a threshold |

<details>
<summary><b>Changing settings from the command line</b></summary>

<br>

Every preference is a GSettings key, so you can script it:

```bash
SCHEMAS=~/.local/share/gnome-shell/extensions/headroom@bowenaguero.github.io/schemas

gsettings --schemadir "$SCHEMAS" list-recursively org.gnome.shell.extensions.headroom
gsettings --schemadir "$SCHEMAS" set org.gnome.shell.extensions.headroom refresh-interval 120
gsettings --schemadir "$SCHEMAS" set org.gnome.shell.extensions.headroom notify-thresholds "[50, 80, 95]"
```

</details>

## Privacy

- Headroom connects only to Anthropic (`api.anthropic.com` and `claude.ai`), over HTTPS, and only to read your usage.
- There is no telemetry, no analytics, and no other network traffic.
- Your session key stays in your keyring. Your Claude Code token is read from disk when needed and never copied anywhere.

## FAQ

<details>
<summary><b>Is this an official Anthropic product?</b></summary>

<br>

No. Headroom is an independent, open source project. It is not affiliated with, endorsed by, or sponsored by Anthropic PBC.

</details>

<details>
<summary><b>Is it safe to pipe the install script into bash?</b></summary>

<br>

It's a good habit to read a script before you run it. [scripts/install.sh](scripts/install.sh) is about 60 lines: it checks your GNOME version, downloads the release zip from GitHub, and runs `gnome-extensions install` and `enable` as your user. If you'd rather not pipe it, download the zip yourself and follow [Install from a release zip](#install).

</details>

<details>
<summary><b>Does it track my API spend from the Claude Console?</b></summary>

<br>

No. Headroom shows the usage limits of a Claude **plan**: the 5-hour session, the weekly limits, and extra usage. Pay-as-you-go API billing from an API key isn't covered.

</details>

<details>
<summary><b>Does checking my usage use up my limits?</b></summary>

<br>

No. Headroom reads the same usage figures the claude.ai usage page shows. It never sends a message to Claude, so it doesn't count against any limit.

</details>

<details>
<summary><b>The menu says my Claude Code login has expired.</b></summary>

<br>

Claude Code access tokens expire from time to time, and Headroom deliberately never refreshes them itself, to keep your Claude Code login untouched. Run `claude` once in a terminal, and Headroom will pick up the new login on its next refresh, or right away if you press the refresh button at the top of the menu.

</details>

<details>
<summary><b>I don't see per-model limits.</b></summary>

<br>

They only appear when your plan has them. Also check that **Per-model limits** is turned on in the preferences.

</details>

<details>
<summary><b>The numbers look out of date.</b></summary>

<br>

Headroom refreshes every 5 minutes by default. Press the refresh button at the top of the menu for an instant update, or lower **Refresh every** in the preferences (the minimum is 60 seconds). The bottom of the menu shows when it last updated, and says so if it's offline and showing the last reading.

</details>

<details>
<summary><b>Headroom doesn't show up after installing.</b></summary>

<br>

GNOME Shell only loads new extensions at login, so log out and back in. Then make sure it's enabled:

```bash
gnome-extensions info headroom@bowenaguero.github.io
gnome-extensions enable headroom@bowenaguero.github.io
```

If it's enabled but still missing, check your GNOME version with `gnome-shell --version` (Headroom needs 45 to 49) and look for errors with:

```bash
journalctl -f -o cat /usr/bin/gnome-shell
```

</details>

## Contributing

Bug reports, ideas and pull requests are welcome. For anything bigger than a small fix, please open an issue first so we can agree on the approach.

<details>
<summary><b>Set up a development environment</b></summary>

<br>

You'll need `gjs`, libsoup 3, and Node.js (for linting).

```bash
git clone https://github.com/bowenaguero/headroom.git
cd headroom
make link      # symlink the source folder into ~/.local/share/gnome-shell/extensions
```

To try changes without logging out, run a nested GNOME Shell:

```bash
# GNOME 49 and later
dbus-run-session gnome-shell --devkit --wayland

# GNOME 45 to 48
dbus-run-session -- gnome-shell --nested --wayland
```

Logs from the extension appear in `journalctl -f -o cat /usr/bin/gnome-shell`.

</details>

<details>
<summary><b>Tests, lint and packaging</b></summary>

<br>

```bash
make test      # unit tests and HTTP client tests (needs gjs and libsoup 3)
make lint      # ESLint
make pack      # builds dist/headroom@bowenaguero.github.io.shell-extension.zip
```

CI runs lint, the schema and metadata checks, and the tests on every pull request.

</details>

<details>
<summary><b>Project layout</b></summary>

<br>

```
headroom@bowenaguero.github.io/
├── extension.js      top bar indicator and menu
├── prefs.js          preferences window (libadwaita)
├── lib/
│   ├── api.js        fetching usage over HTTP
│   ├── secret.js     keyring storage for the session key
│   ├── usage.js      parsing, formatting and pace forecast, no GNOME imports
│   └── widgets.js    the ring, bars and other menu widgets
└── schemas/          GSettings schema
scripts/install.sh    one-line installer
tests/                gjs tests
```

</details>

Before opening a pull request, run `make lint` and `make test`, and include a screenshot for any visible change.

## License

Headroom is released under the [MIT License](LICENSE).

<sub>Claude is a trademark of Anthropic PBC. Headroom is not affiliated with, endorsed by, or sponsored by Anthropic.</sub>
