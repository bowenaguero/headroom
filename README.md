# Headroom

**Headroom** is a GNOME Shell extension that shows how much of your Claude usage limits you have left, right in the top bar.

It tracks the 5-hour session window, the weekly limit, per-model weekly limits and extra usage spend, shows when each one resets, and can notify you before you hit a limit.

<p align="center"><img src="docs/menu.png" alt="Headroom's menu showing session, weekly and per-model usage bars with reset countdowns" width="320"></p>

> Headroom is an independent project. It is not affiliated with, endorsed by, or sponsored by Anthropic PBC. Claude is a trademark of Anthropic PBC.

## Features

- **Top bar indicator** with your current session usage, or the weekly usage on plans without a 5-hour window. It turns yellow, orange and red as you approach the limit.
- **Usage menu** with a bar for each limit:
  - Current session (5 hours)
  - Weekly limit (all models)
  - Per-model weekly limits (for example Opus, Sonnet, Fable) when your plan has them
  - Extra usage spend this month, when it is turned on
- **Pace marker** on each bar showing how far through the window you are. It turns yellow when you are using the limit faster than time is passing.
- **Reset countdowns** for every window.
- **Notifications** when usage crosses 75%, 90% and 95%, or thresholds you choose.
- **Used or remaining**: show either how much you have used or how much is left.
- **Two ways to sign in:**
  - Your **Claude Code** login, picked up automatically. Nothing to configure.
  - A **claude.ai session key**, stored in your GNOME keyring.

## Requirements

- GNOME Shell 45, 46, 47, 48 or 49
- libsoup 3 (installed with GNOME)
- libsecret, only for the session key sign-in (installed with GNOME on most distributions)

## Install

### From source

```bash
git clone https://github.com/bowenaguero/headroom.git
cd headroom
make install
```

Then log out and back in (on Wayland), or press <kbd>Alt</kbd>+<kbd>F2</kbd>, type `r` and press <kbd>Enter</kbd> (on X11), and enable it:

```bash
gnome-extensions enable headroom@bowenaguero.github.io
```

`make install` needs the `gnome-extensions` tool, which ships with GNOME Shell.

### For development

```bash
make link      # symlinks the source folder into ~/.local/share/gnome-shell/extensions
```

To try changes without logging out, run a nested GNOME Shell:

```bash
# GNOME 49 and later
dbus-run-session gnome-shell --devkit --wayland
# GNOME 45 to 48
dbus-run-session -- gnome-shell --nested --wayland
```

## Sign in

Open the preferences from the extension's menu, or with `gnome-extensions prefs headroom@bowenaguero.github.io`.

| You have | Do this |
|---|---|
| Claude Code, logged in | Nothing. Headroom reads the login from `~/.claude/.credentials.json`. |
| A claude.ai account | Paste your session key in **Preferences → Account**. |

**Claude Code login.** Headroom only reads the access token; it never refreshes or rewrites it, so your Claude Code login is untouched. When the token expires, run `claude` once and Headroom picks up the new one on its next refresh. If you keep your Claude Code config somewhere else, set the folder in the preferences or use `CLAUDE_CONFIG_DIR`.

**claude.ai session key.** Sign in at claude.ai, open your browser's developer tools, find the `sessionKey` cookie for `claude.ai`, and copy its value (it starts with `sk-ant-`). Headroom stores it in your keyring with libsecret, never in a plain file. It picks your organization automatically.

**Automatic** (the default) uses the Claude Code login when there is one, and the session key otherwise.

## Preferences

| Setting | Default |
|---|---|
| Sign in with | Automatic |
| Top bar shows | Icon and percentage |
| Show what is left | Off |
| Color by usage | On |
| Per-model limits | On |
| Refresh every | 300 seconds |
| Usage alerts | On, at 75, 90 and 95% |

## Privacy

- Headroom talks only to Anthropic (`api.anthropic.com` and `claude.ai`), over HTTPS, to read your usage.
- There is no telemetry, no analytics and no other network traffic.
- Your session key stays in your keyring; your Claude Code token is read from disk and never copied.

## Development

```bash
make test      # unit tests and HTTP client tests (needs gjs, libsoup 3)
make lint      # ESLint
make pack      # builds dist/headroom@bowenaguero.github.io.shell-extension.zip
```

Layout:

```
headroom@bowenaguero.github.io/
  extension.js        top bar indicator and menu
  prefs.js            preferences window (libadwaita)
  lib/api.js          fetching usage over HTTP
  lib/secret.js       keyring storage for the session key
  lib/usage.js        parsing and formatting, no GNOME imports
  schemas/            GSettings schema
  icons/              panel icon
tests/                gjs tests
```

Logs from the extension appear in `journalctl -f -o cat /usr/bin/gnome-shell`.

## License

MIT. See [LICENSE](LICENSE).
