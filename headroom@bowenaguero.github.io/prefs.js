// SPDX-License-Identifier: MIT

import Adw from 'gi://Adw';
import Gdk from 'gi://Gdk';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk';

import {ExtensionPreferences} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';
import {PACKAGE_VERSION} from 'resource:///org/gnome/Shell/Extensions/js/misc/config.js';

import {MOTIONS, MOTION_SECONDS, motionFrame} from './lib/activity.js';
import {panelLimitOptions} from './lib/panel.js';
import {applyGeist} from './lib/prefsStyle.js';
import {isAvailable as secretAvailable, lookupSessionKey, storeSessionKey} from './lib/secret.js';
import {RELEASES_PAGE, Updater, canReplace, installedVersion, isNewer} from './lib/updates.js';

const AUTH_SOURCES = [
    ['auto', 'Automatic'],
    ['claude-code', 'Claude Code login'],
    ['session-key', 'claude.ai session key'],
];

const LOCAL_RANGES = [
    ['today', 'Today'],
    ['week', 'Last 7 days'],
];

const PANEL_MODES = [
    ['icon-and-percent', 'Ring and percentage'],
    ['percent', 'Percentage only'],
    ['icon', 'Ring only'],
];

function comboRow(settings, key, choices, title, subtitle = '') {
    const row = new Adw.ComboRow({
        title,
        subtitle,
        model: Gtk.StringList.new(choices.map(([, label]) => label)),
    });
    const sync = () => {
        const idx = choices.findIndex(([v]) => v === settings.get_string(key));
        row.selected = Math.max(0, idx);
    };
    sync();
    row.connect('notify::selected', () => {
        const value = choices[row.selected]?.[0];
        if (value && value !== settings.get_string(key))
            settings.set_string(key, value);
    });
    settings.connect(`changed::${key}`, sync);
    return row;
}

function switchRow(settings, key, title, subtitle = '') {
    const row = new Adw.SwitchRow({title, subtitle});
    settings.bind(key, row, 'active', Gio.SettingsBindFlags.DEFAULT);
    return row;
}

/**
 * An activity animation, playing while it is in view.
 *
 * @param {string} motion `activity-motion` value
 * @returns {Gtk.DrawingArea}
 */
function motionPreview(motion) {
    const area = new Gtk.DrawingArea({content_width: 16, content_height: 16, valign: Gtk.Align.CENTER});
    let phase = 0.12;
    area.set_draw_func((widget, cr, size) => {
        const {red, green, blue, alpha} = widget.get_color();
        cr.setLineCap(1); // CAIRO_LINE_CAP_ROUND
        for (const s of motionFrame(motion, phase)) {
            cr.setSourceRGBA(red, green, blue, alpha * s.alpha);
            cr.setLineWidth(s.width * size);
            cr.moveTo(s.x1 * size, s.y1 * size);
            cr.lineTo(s.x2 * size, s.y2 * size);
            cr.stroke();
        }
        cr.$dispose();
    });
    area.add_tick_callback((widget, clock) => {
        if (widget.get_settings().gtk_enable_animations) {
            phase = clock.get_frame_time() / 1e6 / MOTION_SECONDS[motion] % 1;
            widget.queue_draw();
        }
        return GLib.SOURCE_CONTINUE;
    });
    return area;
}

/** Picks the animation. Each choice plays next to its name, which alone says little. */
function motionRow(settings) {
    const row = comboRow(settings, 'activity-motion', MOTIONS, 'Animation');
    const factory = inList => {
        const f = new Gtk.SignalListItemFactory();
        f.connect('bind', (_f, item) => {
            // The closed row holds only the chosen item, so positions don't match.
            const [value, name] = MOTIONS.find(([, label]) => label === item.item.string);
            const child = new Gtk.Box({spacing: 8});
            child.append(motionPreview(value));
            child.append(new Gtk.Label({label: name, xalign: 0, hexpand: inList}));
            if (inList) {
                const check = new Gtk.Image({icon_name: 'object-select-symbolic', opacity: item.position === row.selected ? 1 : 0});
                child.append(check);
                child.connect('map', () => {
                    check.opacity = item.position === row.selected ? 1 : 0;
                });
            }
            item.child = child;
        });
        f.connect('unbind', (_f, item) => {
            item.child = null;
        });
        return f;
    };
    row.factory = factory(false);
    row.list_factory = factory(true);
    return row;
}

/**
 * Shows `widget` only while the sign-in choice is one of `sources`, so the
 * account page lists just what applies.
 *
 * @param {Gio.Settings} settings extension settings
 * @param {Gtk.Widget} widget row or group
 * @param {string[]} sources auth-source values that need it
 */
function showFor(settings, widget, sources) {
    const sync = () => {
        widget.visible = sources.includes(settings.get_string('auth-source'));
    };
    sync();
    settings.connect('changed::auth-source', sync);
}

/**
 * Parses "75, 90, 95" into [75, 90, 95]. Returns null if any value is not a
 * whole number between 1 and 100.
 *
 * @param {string} text user input
 * @returns {number[]|null}
 */
function parseThresholds(text) {
    const parts = text.split(/[\s,]+/).filter(Boolean);
    const values = parts.map(Number);
    if (values.some(v => !Number.isInteger(v) || v < 1 || v > 100))
        return null;
    return [...new Set(values)].sort((a, b) => a - b);
}

/**
 * Opens a small dialog that waits for a key combination and passes it to
 * `done` as an accelerator string, or '' when Backspace clears it. Escape
 * cancels. A combination needs Ctrl, Alt or Super, except for function keys,
 * so a plain letter cannot take over typing everywhere.
 *
 * @param {Gtk.Window} parent preferences window
 * @param {function(string): void} done called with the new accelerator
 */
function captureShortcut(parent, done) {
    const dialog = new Adw.Window({
        transient_for: parent,
        modal: true,
        resizable: false,
        default_width: 380,
        title: 'Set shortcut',
    });
    const status = new Adw.StatusPage({
        icon_name: 'preferences-desktop-keyboard-shortcuts-symbolic',
        title: 'Press a shortcut',
        description: 'Esc to cancel, Backspace to turn the shortcut off',
    });
    const view = new Adw.ToolbarView();
    view.add_top_bar(new Adw.HeaderBar());
    view.set_content(status);
    dialog.set_content(view);

    const keys = new Gtk.EventControllerKey();
    keys.connect('key-pressed', (_c, keyval, _keycode, state) => {
        const mods = state & Gtk.accelerator_get_default_mod_mask();
        const key = Gdk.keyval_to_lower(keyval);
        if (!mods && key === Gdk.KEY_Escape) {
            dialog.close();
            return Gdk.EVENT_STOP;
        }
        if (!mods && key === Gdk.KEY_BackSpace) {
            done('');
            dialog.close();
            return Gdk.EVENT_STOP;
        }
        const functionKey = key >= Gdk.KEY_F1 && key <= Gdk.KEY_F35;
        const strong = Gdk.ModifierType.CONTROL_MASK | Gdk.ModifierType.ALT_MASK | Gdk.ModifierType.SUPER_MASK;
        if (!Gtk.accelerator_valid(key, mods) || (!(mods & strong) && !functionKey)) {
            status.description = 'Use Ctrl, Alt or Super with a key, or a function key';
            return Gdk.EVENT_STOP;
        }
        done(Gtk.accelerator_name(key, mods));
        dialog.close();
        return Gdk.EVENT_STOP;
    });
    dialog.add_controller(keys);
    dialog.present();
}

export default class HeadroomPreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const settings = this.getSettings();
        window.set_default_size(640, 760);
        applyGeist(window, this.dir);

        // What you look at, what tells you things, and how it connects: the
        // settings people change most come first.
        const general = new Adw.PreferencesPage({
            title: 'General',
            icon_name: 'preferences-system-symbolic',
        });
        general.add(this._topBarGroup(settings));
        general.add(this._activityGroup(settings));
        general.add(this._menuGroup(settings));
        general.add(this._shortcutGroup(window, settings));
        general.add(this._aboutGroup(window));
        window.add(general);

        const alerts = new Adw.PreferencesPage({
            title: 'Alerts',
            icon_name: 'preferences-system-notifications-symbolic',
        });
        alerts.add(this._notificationGroup(window, settings));
        window.add(alerts);

        const account = new Adw.PreferencesPage({
            title: 'Account',
            icon_name: 'system-users-symbolic',
        });
        account.add(this._signInGroup(settings));
        account.add(this._claudeCodeGroup(settings));
        account.add(this._sessionKeyGroup(window, settings));
        account.add(this._refreshGroup(settings));
        account.add(new Adw.PreferencesGroup({
            description: 'Headroom is not affiliated with Anthropic. Claude is a trademark of Anthropic PBC.',
        }));
        window.add(account);
    }

    _topBarGroup(settings) {
        const group = new Adw.PreferencesGroup({title: 'Top bar'});
        group.add(comboRow(settings, 'panel-mode', PANEL_MODES, 'Style'));
        group.add(comboRow(settings, 'panel-limit', panelLimitOptions(), 'Limit',
            'Automatic shows the session'));
        const week = switchRow(settings, 'panel-week-ring', 'Week inside the ring',
            'A second ring for the weekly limit, while the top bar shows the session');
        const syncWeek = () => {
            week.sensitive = settings.get_string('panel-mode') !== 'percent';
        };
        settings.connect('changed::panel-mode', syncWeek);
        syncWeek();
        group.add(week);
        group.add(switchRow(settings, 'show-remaining', 'Show what’s left',
            'Count down from 100% instead of up from 0%'));
        group.add(switchRow(settings, 'color-indicator', 'Warning colors',
            'Turn amber, orange and red from 75%, here and in the menu'));
        group.add(switchRow(settings, 'status-check', 'Claude Code problems',
            'Show when Claude’s status page, status.claude.com, reports one'));
        return group;
    }

    _activityGroup(settings) {
        const group = new Adw.PreferencesGroup({
            title: 'Claude activity',
            description: 'See when Claude Code is working, done or needs you. This adds hooks to Claude Code’s settings that ' +
                'note each session’s state on this computer, never your prompts or code. Turning it off removes them. ' +
                'The menu also estimates each session’s context and cache from its log.',
        });
        group.add(switchRow(settings, 'activity-enabled', 'Show Claude activity'));
        const labels = switchRow(settings, 'activity-labels', 'Label and timer',
            'Show “Editing 1m 12s” in the top bar, not only the animation');
        const motion = motionRow(settings);
        for (const row of [labels, motion]) {
            settings.bind('activity-enabled', row, 'sensitive', Gio.SettingsBindFlags.GET);
            group.add(row);
        }
        return group;
    }

    _menuGroup(settings) {
        const group = new Adw.PreferencesGroup({title: 'Menu'});
        group.add(switchRow(settings, 'show-models', 'Per-model limits',
            'List the weekly limit of each model under the weekly total'));
        group.add(switchRow(settings, 'local-analytics', 'Claude Code usage',
            'Tokens and estimated cost by project, read from Claude Code’s logs. ' +
            'Only counts and names are kept, and nothing leaves this computer'));
        const range = comboRow(settings, 'local-analytics-range', LOCAL_RANGES, 'Claude Code period');
        settings.bind('local-analytics', range, 'sensitive', Gio.SettingsBindFlags.GET);
        group.add(range);
        return group;
    }

    _signInGroup(settings) {
        const group = new Adw.PreferencesGroup({
            title: 'Sign in',
            description: 'Automatic uses your Claude Code login when there is one, and a claude.ai session key otherwise.',
        });
        group.add(comboRow(settings, 'auth-source', AUTH_SOURCES, 'Sign in with'));
        return group;
    }

    _claudeCodeGroup(settings) {
        const group = new Adw.PreferencesGroup({
            title: 'Claude Code',
            description: 'Headroom reads your login and usage logs from Claude Code’s folder. Leave it blank for ~/.claude.',
        });
        const dirRow = new Adw.EntryRow({
            title: 'Claude Code folder',
            text: settings.get_string('claude-config-dir'),
            show_apply_button: true,
        });
        dirRow.connect('apply', () => settings.set_string('claude-config-dir', dirRow.text.trim()));
        group.add(dirRow);
        return group;
    }

    _sessionKeyGroup(window, settings) {
        const group = new Adw.PreferencesGroup({
            title: 'claude.ai session key',
            description: 'Sign in at claude.ai, open the browser’s developer tools, and copy the value of the “sessionKey” cookie. ' +
                'The key is kept in your GNOME keyring.',
        });

        const keyRow = new Adw.PasswordEntryRow({
            title: 'Session key',
            show_apply_button: true,
        });
        secretAvailable().then(ok => {
            if (!ok) {
                keyRow.sensitive = false;
                keyRow.title = 'Session key (needs libsecret)';
            }
        });

        lookupSessionKey(null).then(key => {
            if (key)
                keyRow.text = key;
        }).catch(e => console.warn(`Headroom: could not read session key: ${e.message}`));

        keyRow.connect('apply', async () => {
            const key = keyRow.text.trim();
            if (key && !key.startsWith('sk-ant-')) {
                window.add_toast(new Adw.Toast({title: 'Session keys start with “sk-ant-”'}));
                return;
            }
            try {
                await storeSessionKey(key);
                // A new key may belong to another account: pick the org again.
                settings.set_string('organization-id', '');
                settings.set_uint('session-key-revision', settings.get_uint('session-key-revision') + 1);
                window.add_toast(new Adw.Toast({title: key ? 'Session key saved to the keyring' : 'Session key removed'}));
            } catch (e) {
                window.add_toast(new Adw.Toast({title: `Could not save the key: ${e.message}`}));
            }
        });
        group.add(keyRow);
        showFor(settings, group, ['auto', 'session-key']);
        return group;
    }

    _refreshGroup(settings) {
        const group = new Adw.PreferencesGroup({
            title: 'Checking',
            description: 'After a failed check Headroom waits longer each time, and it waits out a rate limit from Claude.',
        });

        const refresh = new Adw.SpinRow({
            title: 'Check every',
            subtitle: 'Seconds between checks, at the normal pace',
            adjustment: new Gtk.Adjustment({lower: 60, upper: 3600, step_increment: 30, page_increment: 300}),
        });
        settings.bind('refresh-interval', refresh, 'value', Gio.SettingsBindFlags.DEFAULT);
        group.add(refresh);

        group.add(switchRow(settings, 'adaptive-refresh', 'Adapt to activity',
            'Check up to 4× as often near a limit or while usage climbs, and up to 4× less often when nothing changes or you’re away. Never more than once a minute'));

        return group;
    }

    _notificationGroup(window, settings) {
        const group = new Adw.PreferencesGroup({
            title: 'Notifications',
            description: 'For the session and the weekly limit. Each alert fires once per climb.',
        });

        group.add(switchRow(settings, 'notifications-enabled', 'Usage alerts',
            'Notify as usage crosses each threshold'));

        const current = () => settings.get_value('notify-thresholds').deepUnpack().join(', ');
        const row = new Adw.EntryRow({
            title: 'Thresholds, in percent',
            text: current(),
            show_apply_button: true,
        });
        row.connect('apply', () => {
            const values = parseThresholds(row.text);
            if (!values || values.length === 0) {
                window.add_toast(new Adw.Toast({title: 'Enter whole numbers from 1 to 100, separated by commas'}));
                row.text = current();
                return;
            }
            settings.set_value('notify-thresholds', new GLib.Variant('ai', values));
            row.text = current();
        });
        settings.bind('notifications-enabled', row, 'sensitive', Gio.SettingsBindFlags.GET);
        group.add(row);

        const resetRow = switchRow(settings, 'notify-reset', 'Fresh-again alerts',
            'Notify when a limit resets after you passed the lowest threshold');
        settings.bind('notifications-enabled', resetRow, 'sensitive', Gio.SettingsBindFlags.GET);
        group.add(resetRow);

        return group;
    }

    _shortcutGroup(window, settings) {
        const group = new Adw.PreferencesGroup({title: 'Shortcuts'});

        group.add(switchRow(settings, 'scroll-to-switch', 'Scroll to switch limits',
            'Scroll over the indicator to show the session, weekly or a per-model limit'));
        group.add(switchRow(settings, 'middle-click-refresh', 'Middle-click to refresh',
            'Check your usage now without opening the menu'));

        const row = new Adw.ActionRow({
            title: 'Open the menu',
            subtitle: 'Keyboard shortcut, from anywhere',
        });
        const accel = () => settings.get_strv('toggle-menu-shortcut')[0] ?? '';
        const shortcut = new Gtk.Label({valign: Gtk.Align.CENTER, css_classes: ['dim-label']});
        const set = new Gtk.Button({label: 'Set…', valign: Gtk.Align.CENTER});
        const clear = new Gtk.Button({
            icon_name: 'edit-clear-symbolic',
            tooltip_text: 'Turn off',
            valign: Gtk.Align.CENTER,
            css_classes: ['flat'],
        });
        const sync = () => {
            const [ok, key, mods] = Gtk.accelerator_parse(accel());
            shortcut.label = ok && key ? Gtk.accelerator_get_label(key, mods) : 'Off';
            clear.sensitive = accel() !== '';
        };
        sync();
        settings.connect('changed::toggle-menu-shortcut', sync);
        set.connect('clicked', () => captureShortcut(window, value =>
            settings.set_strv('toggle-menu-shortcut', value ? [value] : [])));
        clear.connect('clicked', () => settings.set_strv('toggle-menu-shortcut', []));
        row.add_suffix(shortcut);
        row.add_suffix(set);
        row.add_suffix(clear);
        row.activatable_widget = set;
        group.add(row);

        return group;
    }

    /** The running version, and a button that looks for a newer one. */
    _aboutGroup(window) {
        // The metadata comes from the running shell, so after an update it is
        // still the old version until the next login.
        const version = this.metadata['version-name'];
        const updater = new Updater({version, shellVersion: PACKAGE_VERSION});
        const cancellable = new Gio.Cancellable();
        let release = null;

        const group = new Adw.PreferencesGroup({title: 'About'});
        const row = new Adw.ActionRow({title: `Version ${version}`});
        const notes = new Gtk.Button({label: 'Release page ↗', valign: Gtk.Align.CENTER, css_classes: ['flat']});
        const button = new Gtk.Button({valign: Gtk.Align.CENTER});
        row.add_suffix(notes);
        row.add_suffix(button);
        group.add(row);

        const show = (subtitle, {label = 'Check for updates', busy = false, page = false, primary = false, done = false} = {}) => {
            row.subtitle = GLib.markup_escape_text(subtitle, -1);
            button.label = label;
            button.sensitive = !busy;
            button.visible = !done;
            button.css_classes = primary ? ['suggested-action'] : [];
            notes.visible = page;
        };
        const showInstalled = next => show(`Version ${next} is installed. Log out and back in to start using it`, {done: true});

        const check = async () => {
            show('Checking…', {busy: true});
            release = await updater.check(cancellable);
            if (!release)
                show('You’re up to date');
            else if (canReplace(this.dir))
                show(`Version ${release.version} is available`, {label: 'Update', page: true, primary: true});
            else
                show(`Version ${release.version} is available. Update it the way you installed it`, {page: true, done: true});
        };
        const install = async () => {
            show(`Installing version ${release.version}…`, {label: 'Update', busy: true});
            await updater.install(release, this.dir, cancellable);
            showInstalled(release.version);
        };

        button.connect('clicked', async () => {
            try {
                await (release ? install() : check());
            } catch (e) {
                if (cancellable.is_cancelled())
                    return;
                release = null;
                show(e.message, {label: 'Try again', page: true});
            }
        });
        notes.connect('clicked', () => Gio.AppInfo.launch_default_for_uri(release?.page ?? RELEASES_PAGE, null));
        window.connect('close-request', () => {
            cancellable.cancel();
            updater.destroy();
            return false;
        });

        const onDisk = installedVersion(this.dir);
        if (isNewer(onDisk, version))
            showInstalled(onDisk);
        else
            show('Asks GitHub for a newer version, only when you press the button');
        return group;
    }
}
