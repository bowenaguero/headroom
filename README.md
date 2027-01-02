<div align="center">

<img src="docs/logo.svg" alt="" width="104" height="104">

# Headroom

**Your Claude usage limits, always one glance away in the GNOME top bar.**

See how much of your session and weekly limits you have left, when they reset,<br>
and get a heads-up before you run out.

[![GNOME Shell 45–51](https://img.shields.io/badge/GNOME%20Shell-45%E2%80%9351-4a86cf?logo=gnome&logoColor=white)](#requirements)
[![License: MIT](https://img.shields.io/badge/license-MIT-2ec27e)](LICENSE)
[![CI](https://github.com/bowenaguero/headroom/actions/workflows/ci.yml/badge.svg)](https://github.com/bowenaguero/headroom/actions/workflows/ci.yml)

[Install](#install) · [Sign in](#sign-in) · [Preferences](#preferences) · [FAQ](#faq) · [Contributing](#contributing)

<br>

<img src="docs/menu.png" alt="Headroom's menu open from the top bar, where Claude Code shows as editing for 1 minute 12 seconds next to an amber ring at 78%: the 5-hour limit runs out in about 31 minutes at your current pace and resets in 2 hours 12 minutes, with a chart of the session so far, then three tabs that read Sessions: 2 open, Week, Opus: 76% in amber, and Tokens today: 22.1M. The sessions tab is open, with one session editing in web-app and one done in docs, each with the context it carries" width="376">

</div>

<br>

## Why Headroom

Claude plans meter your usage in rolling windows: a 5-hour session, a weekly limit, and on some plans separate weekly limits per model. Checking them means opening a browser tab in the middle of your work. Headroom puts the number you care about in the top bar as a small ring that fills and changes color as it climbs. It works out whether you'll run out before the window resets, and tells you before you hit the ceiling, so a limit never takes you by surprise.

It works with the Claude Code login you already have, with nothing to configure.

On a Mac? There's a [macOS version](https://github.com/bowenaguero/headroom-macos) with the same features.

## Features

<table>
<tr>
<td width="50%" valign="top">

**A ring in the top bar**<br>
Your current session usage (or weekly usage on plans without a 5-hour window, or monthly spend on plans like Claude Enterprise that have only that) as a ring and a percentage that warm up in color as you get closer to the limit.

</td>
<td width="50%" valign="top">

**Every limit in one menu**<br>
A large ring for the current session, over three tabs: your open sessions, your weekly limits and your tokens. Each tab shows its latest number, so you see the weekly limit closest to running out, or a session that needs you, whichever tab is open. Inside are every per-model limit your plan has, extra usage, and tokens by project and model with what they'd be worth at API prices. On a plan with only a monthly spend limit, it shows the money left and how much you can spend a day to last the month.

</td>
</tr>
<tr>
<td valign="top">

**Pace forecast**<br>
Headroom tells you if you're on pace to last, or when you'll run out, like *Runs out in ~55m at your current pace*. The forecast follows how fast you've used Claude over the last half hour, and falls back to your average for the window until it has enough readings. A tick on each bar shows how far through the window you are.

</td>
<td valign="top">

**Reset countdowns**<br>
Every window shows when it resets, like *Resets in 1h 30m* or *Resets Wed 23:45*.

</td>
</tr>
<tr>
<td valign="top">

**Usage history**<br>
A small chart of your current session (or week) so far, with your recent rate, like *Using 12% per hour*, and a dashed line showing where you're heading. Readings are kept on your computer only.

</td>
<td valign="top">

**Fresh-again alerts**<br>
When a limit you'd pushed past your lowest alert threshold resets, Headroom tells you: *Your Claude session is fresh again*.

</td>
</tr>
<tr>
<td valign="top">

**Top bar shortcuts**<br>
Scroll over the ring to switch between the session, the weekly limit and each per-model limit. Middle-click it to refresh now. Set a keyboard shortcut to open the menu from anywhere.

</td>
<td valign="top">

**Claude Code usage by project**<br>
Tokens and an estimated cost for today or the last 7 days, split by project and model, read from Claude Code's logs on your computer. Costs are estimates at API list prices, handy for seeing where your usage goes even on a subscription.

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
Reads your usage and Claude's status straight from Anthropic, over HTTPS. No telemetry, no analytics, no third parties.

</td>
</tr>
<tr>
<td colspan="2" valign="top">

**What Claude is doing**<br>
Next to the ring, see when Claude Code is thinking, editing, running a command or compacting, and for how long, like *Editing 1m 12s*. It turns blue when Claude needs permission or has a question, and tells you when it's done or has hit a limit. The menu lists every open session. Off until you turn it on.

</td>
</tr>
<tr>
<td valign="top">

**Every session at a glance**<br>
The menu says when a session's prompt cache is about to expire, so you can reply before it has to be read in again at full price. It also shows how much context each one carries, like *61K context, cache lasts 42m*. Click a session to bring its window forward.

</td>
<td valign="top">

**Is it me or is it Claude?**<br>
When Anthropic's status page reports a problem with Claude Code, a small warning mark appears by the ring, and the menu says what's wrong and since when.

</td>
</tr>
<tr>
<td colspan="2" valign="top">

**Two limits in one ring**<br>
Turn on **Week inside the ring** to draw the weekly limit as a second ring inside the session's. Each one takes its own warning color.

</td>
</tr>
</table>

The other two tabs hold your limits and your tokens:

<p align="center">
<img src="docs/menu-limits.png" alt="The menu with the limits tab open: all models at 46%, Fable at 61% and Opus at 76% with marks for how much of the week has passed, a note that Opus runs out before it resets, and $12.40 of $50 extra usage" width="376" align="top">
<img src="docs/menu-tokens.png" alt="The menu with the tokens tab open: today's tokens are worth about $23.65, listed by project and by model" width="376" align="top">
</p>

## Requirements

- **GNOME Shell 45, 46, 47, 48, 49, 50 or 51**, on Wayland or X11
- **A Claude plan with usage limits**, such as Pro or Max, signed in through Claude Code or claude.ai
- libsoup 3 and libsecret, which ship with GNOME on almost every distribution

## Install

### Quick install

Run this in a terminal:

```bash
curl -fsSL https://raw.githubusercontent.com/bowenaguero/headroom/main/scripts/install.sh | bash
```

It downloads the latest release, installs it for your user, and turns it on. GNOME only loads new extensions at login, so if the ring doesn't appear in your top bar right away, log out and back in.

To update, open **Preferences → General → About** and press **Check for updates**, then **Update**. Log out and back in to start using the new version. Running the command above again works too.

### From a release zip

1. Download `headroom@bowenaguero.github.io.shell-extension.zip` from the [latest release](https://github.com/bowenaguero/headroom/releases/latest).
2. Install it and turn it on:

   ```bash
   gnome-extensions install --force headroom@bowenaguero.github.io.shell-extension.zip
   gnome-extensions enable headroom@bowenaguero.github.io
   ```

3. Log out and back in. You can also turn it on in the **Extensions** app.

### From source

```bash
git clone https://github.com/bowenaguero/headroom.git
cd headroom
make install
```

To update, run `git pull` and `make install` again, then log out and back in.

### Uninstall

```bash
gnome-extensions uninstall headroom@bowenaguero.github.io
```

More install details, including how releases are made, are in [docs/install.md](docs/install.md).

## Sign in

If you use Claude Code, there's nothing to do. Headroom finds your login on its own.

| You have | What to do |
|---|---|
| **Claude Code**, logged in | Nothing. Headroom reads your login from `~/.claude/.credentials.json`. |
| **A claude.ai account** | Paste your session key in **Preferences → Account**. |

By default Headroom uses your Claude Code login when there is one and falls back to the session key otherwise. You can pin either one in the preferences.

<p align="center"><img src="docs/signin.png" alt="Headroom's menu when not signed in, asking you to log in to Claude Code or add a claude.ai session key, with an Open preferences button" width="360"></p>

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

Settings are split into three pages: **General** (top bar, menu, shortcuts and updates), **Alerts** and **Account** (sign-in and how often to check).

| Setting | Default | What it does |
|---|---|---|
| Sign in with | Automatic | Claude Code login, claude.ai session key, or whichever is available |
| Claude Code folder | `~/.claude` | Where to look for the Claude Code login |
| Top bar style | Ring and percentage | Ring and percentage, percentage only, or ring only |
| Top bar limit | Automatic | Which limit the top bar shows: the session (or the week, without one), the weekly limit, or one model's weekly limit |
| Week inside the ring | Off | Draw the weekly limit inside the session's ring |
| Claude Code problems | On | Show when Anthropic's status page reports a problem with Claude Code |
| Show what’s left | Off | Show remaining headroom instead of usage |
| Warning colors | On | Turn amber, orange and red from 75%, in the top bar and the menu |
| Per-model limits | On | Show per-model weekly limits in the menu |
| Check every | 300 seconds | The normal pace between checks, from 60 seconds to an hour |
| Adapt to activity | On | Speed up or slow down from that pace (see below) |
| Usage alerts | On, at 75, 90 and 95% | Notify when the session, weekly or monthly limit crosses a threshold |
| Fresh-again alerts | On | Notify when a limit resets after passing your lowest threshold (needs usage alerts on) |
| Scroll to switch limits | On | Scroll over the indicator to change the top bar limit |
| Middle-click to refresh | On | Middle-click the indicator to check your usage now |
| Open the menu | Off | A keyboard shortcut, such as Super+U, that opens Headroom's menu |
| Show Claude activity | Off | Show what Claude Code is doing (see below) |
| Label and timer | On | Show the activity's name and time in the top bar, not only the animation |
| Animation | Orbit | Orbit, Burst or Wave |
| Claude Code usage | On | Show **Tokens used** in the menu, by project, with an estimated cost, from the logs on this computer |
| Claude Code period | Today | Count Claude Code usage for today or the last 7 days (also a switch in the menu) |

With **Show Claude activity** on, the top bar shows what Claude Code is doing next to the ring:

<p align="center"><img src="docs/activity.png" alt="The top bar in each state, next to the usage ring: thinking, compacting, needs permission, has a question, done, and limit reached" width="310"></p>

<details>
<summary><b>How adaptive refresh works</b></summary>

<br>

**Check every** sets the normal pace. With **Adapt to activity** on, Headroom moves away from it as things change:

| When | Pace (with the default 5 minutes) |
|---|---|
| A limit is within 5 points of an alert threshold or of 100% | 4× as often (75 s) |
| Usage moved since the last check | 2× as often (2.5 min) |
| Nothing changed for 3 checks, then 6 | 2×, then 4× less often (10, then 20 min) |
| No keyboard or mouse input for 10 minutes | 4× less often (20 min), back to normal when you return |
| A window with usage in it resets before the next check | Right after the reset |

It never checks more than once a minute or waits more than an hour. Usage that keeps moving while you're away, such as a coding agent running on its own, still counts as activity. Opening the menu refreshes a reading older than the normal pace.

Failed checks back off whether or not it's on: network errors retry after a minute, doubling up to 15 minutes, and recheck as soon as the network comes back. When Claude rate limits Headroom, it waits as long as Claude asks, or backs off from 5 minutes. While the screen is locked GNOME turns extensions off, so nothing is checked; Headroom checks again when you unlock, and shortly after the computer wakes from sleep.

</details>

<details>
<summary><b>How Claude activity works</b></summary>

<br>

Turning on **Show Claude activity** adds [hooks](https://code.claude.com/docs/en/hooks) to `settings.json` in your Claude Code folder. Claude Code then runs a small script at each step, which notes the session's state in a file that Headroom watches.

- Your own hooks and settings are kept, and a copy of the file from before the change is saved next to it as `settings.json.headroom-backup`.
- Turning it off takes only Headroom's hooks out again. Do that before you uninstall Headroom. If you forget, the hooks are harmless, and you can delete the entries that mention `headroom`.
- Hooks are read when a session starts or its settings change, so a session that's already open appears when it next does something.
- After you approve a long command, *Needs permission* stays until the command finishes, because Claude Code doesn't report the approval itself.
- Versions of Claude Code before 2.1.335 don't report interruptions. If you stop one of those while it's thinking, Headroom shows it as working for up to 15 minutes, or until your next prompt.
- The context is the size of the last reply's prompt in the session's log, and leaves out subagents. The log doesn't say how big the model's context window is, so there is no percentage. It is empty right after compacting, until the next reply.
- The cache time is an estimate, counted from the last reply. It is hidden while Claude is working, since each request starts it over.
- Clicking a session finds the terminal or editor it was started from. When one program has several windows, such as GNOME Terminal, Headroom goes by the window whose title names the session's folder. When it can't tell, or inside tmux or screen, the row can't be clicked. It brings the window forward, but can't pick a tab.
- It covers Claude Code on this computer, not claude.ai chats.

</details>

<details>
<summary><b>Changing settings from the command line</b></summary>

<br>

Every preference is a GSettings key, so you can script it:

```bash
SCHEMAS=~/.local/share/gnome-shell/extensions/headroom@bowenaguero.github.io/schemas

gsettings --schemadir "$SCHEMAS" list-recursively org.gnome.shell.extensions.headroom
gsettings --schemadir "$SCHEMAS" set org.gnome.shell.extensions.headroom refresh-interval 120
gsettings --schemadir "$SCHEMAS" set org.gnome.shell.extensions.headroom notify-thresholds "[50, 80, 95]"
gsettings --schemadir "$SCHEMAS" set org.gnome.shell.extensions.headroom toggle-menu-shortcut "['<Super>u']"
```

</details>

## Privacy

- On its own, Headroom connects only to Anthropic (`api.anthropic.com` and `claude.ai`), over HTTPS, and only to read your usage.
- It also reads Anthropic's public status page (`status.claude.com`) to show problems with Claude Code. No login or anything about you is sent. Turn it off under **Claude Code problems**.
- It connects to GitHub only when you press **Check for updates** or **Update** in the preferences. Nothing about you or your usage is sent.
- There is no telemetry, no analytics, and no other network traffic.
- Claude Code usage is read from the session logs in the Claude Code folder (`projects/`), in place, and only token counts, model names, times and project folder names are kept, in memory. Prompts, replies and code are skipped and never stored or sent. Turn it off under **Claude Code usage**.
- With **Show Claude activity** on, the session ID, folder, path of its log, last event, tool name, process ID and times of each open Claude Code session are kept in `~/.local/share/headroom/activity`, and deleted when the session ends. Prompts, commands, file contents and replies are never saved.
- Usage history (percentages and times only) is kept in `~/.cache/headroom/history.json` and never leaves your computer. Delete the file to clear it.
- Your session key stays in your keyring. Your Claude Code token is read from disk when needed and never copied anywhere.

## FAQ

<details>
<summary><b>Is this an official Anthropic product?</b></summary>

<br>

No. Headroom is an independent, open source project. It is not affiliated with, endorsed by, or sponsored by Anthropic PBC.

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

They only appear when your plan has them, under **Weekly limit** in the menu. Click it to open the list. Also check that **Per-model limits** is turned on in the preferences.

</details>

<details>
<summary><b>The numbers look out of date.</b></summary>

<br>

Headroom refreshes every 5 minutes by default, more often near a limit and less often when nothing is changing. Opening the menu refreshes anything older than that. Press the refresh button at the top of the menu for an instant update, or lower **Check every** in **Preferences → Account** (the minimum is 60 seconds). The bottom of the menu shows when it last updated. If Headroom is offline, an amber note at the top says the numbers are your last reading.

</details>

<details>
<summary><b>The menu isn't using the Geist font.</b></summary>

<br>

Headroom comes with Geist, but only GNOME 48 and later can load a font from an extension. On GNOME 45 to 47 it uses your system font unless you install [Geist](https://vercel.com/font) yourself.

</details>

<details>
<summary><b>Headroom doesn't show up after installing.</b></summary>

<br>

GNOME Shell only loads new extensions at login, so log out and back in. Then make sure it's enabled:

```bash
gnome-extensions info headroom@bowenaguero.github.io
gnome-extensions enable headroom@bowenaguero.github.io
```

If it's enabled but still missing, check your GNOME version with `gnome-shell --version` (Headroom needs 45 to 51) and look for errors with:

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
make validate  # metadata.json and settings schema checks
make pack      # builds dist/headroom@bowenaguero.github.io.shell-extension.zip (reproducibly)
make check     # all of the above, plus a check of the zip's contents
```

CI runs all of these on every pull request, then boots a real headless GNOME Shell for each supported version and checks the extension enables, disables and opens its preferences without errors. See [docs/ci.md](docs/ci.md).

</details>

<details>
<summary><b>Project layout</b></summary>

<br>

```
headroom@bowenaguero.github.io/
├── extension.js      top bar indicator and menu
├── prefs.js          preferences window (libadwaita)
├── hooks/
│   └── activity.sh   run by Claude Code's hooks to note what a session is doing
├── lib/
│   ├── activity.js   Claude Code's states, animations and hook settings, no GNOME imports
│   ├── activityStore.js  watches session files and edits Claude Code's settings
│   ├── api.js        fetching usage and Claude's status over HTTP
│   ├── context.js    a session's context and cache, from the end of its log, no GNOME imports
│   ├── fonts.js      loads the bundled Geist font
│   ├── panel.js      which limit the top bar shows, no GNOME imports
│   ├── prefsStyle.js Geist styling for the preferences window
│   ├── secret.js     keyring storage for the session key
│   ├── status.js     reads Claude's status page, no GNOME imports
│   ├── updates.js    finds and installs new releases, for the preferences
│   ├── usage.js      parsing, formatting and pace forecast, no GNOME imports
│   ├── widgets.js    the ring, bars and other menu widgets
│   └── windows.js    finds the window a session runs in, no GNOME imports
├── stylesheet.css    menu and top bar styles, with the Geist colors they use
├── fonts/            Geist, under the SIL Open Font License
└── schemas/          GSettings schema
scripts/install.sh    one-line installer
scripts/ci/           CI checks and the GNOME Shell smoke test
tests/                gjs tests
```

</details>

Before opening a pull request, run `make lint` and `make test`, and include a screenshot for any visible change. Pull request titles follow [Conventional Commits](https://www.conventionalcommits.org/) (`feat: …`, `fix: …`), because releases and the changelog are generated from them. See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

Headroom is released under the [MIT License](LICENSE). It bundles the Geist typeface, which is under the [SIL Open Font License](headroom@bowenaguero.github.io/fonts/OFL.txt).

<sub>Claude is a trademark of Anthropic PBC. Headroom is not affiliated with, endorsed by, or sponsored by Anthropic.</sub>
