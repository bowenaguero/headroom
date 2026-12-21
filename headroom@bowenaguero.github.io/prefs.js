// SPDX-License-Identifier: MIT

import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk';

import {ExtensionPreferences} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

import {isAvailable as secretAvailable, lookupSessionKey, storeSessionKey} from './lib/secret.js';

const AUTH_SOURCES = [
    ['auto', 'Automatic'],
    ['claude-code', 'Claude Code login'],
    ['session-key', 'claude.ai session key'],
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

export default class HeadroomPreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const settings = this.getSettings();
        window.set_default_size(620, 720);

        const page = new Adw.PreferencesPage({
            title: 'Headroom',
            icon_name: 'preferences-system-symbolic',
        });
        window.add(page);

        page.add(this._accountGroup(window, settings));
        page.add(this._displayGroup(settings));
        page.add(this._refreshGroup(settings));
        page.add(this._notificationGroup(window, settings));
        page.add(this._localGroup(settings));

        const about = new Adw.PreferencesGroup({
            description: 'Headroom is not affiliated with Anthropic. Claude is a trademark of Anthropic PBC.',
        });
        page.add(about);
    }

    _accountGroup(window, settings) {
        const group = new Adw.PreferencesGroup({
            title: 'Account',
            description: 'Automatic uses your Claude Code login when there is one, and a claude.ai session key otherwise.',
        });

        group.add(comboRow(settings, 'auth-source', AUTH_SOURCES, 'Sign in with'));

        const dirRow = new Adw.EntryRow({
            title: 'Claude Code folder (blank for ~/.claude)',
            text: settings.get_string('claude-config-dir'),
            show_apply_button: true,
        });
        dirRow.connect('apply', () => settings.set_string('claude-config-dir', dirRow.text.trim()));
        group.add(dirRow);

        const keyRow = new Adw.PasswordEntryRow({
            title: 'claude.ai session key',
            show_apply_button: true,
        });
        secretAvailable().then(ok => {
            if (!ok) {
                keyRow.sensitive = false;
                keyRow.title = 'claude.ai session key (needs libsecret)';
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

        const help = new Adw.ActionRow({
            title: 'Where to find the session key',
            subtitle: 'Sign in at claude.ai, open the browser’s developer tools, and copy the value of the “sessionKey” cookie.',
        });
        group.add(help);

        return group;
    }

    _displayGroup(settings) {
        const group = new Adw.PreferencesGroup({title: 'Display'});

        group.add(comboRow(settings, 'panel-mode', PANEL_MODES, 'Top bar shows'));
        group.add(switchRow(settings, 'show-remaining', 'Show what is left',
            'Display remaining percentage instead of used'));
        group.add(switchRow(settings, 'color-indicator', 'Color by usage',
            'Turn yellow, orange and red as limits get close'));
        group.add(switchRow(settings, 'show-models', 'Per-model limits',
            'List weekly limits for individual models in the menu'));

        return group;
    }

    _refreshGroup(settings) {
        const group = new Adw.PreferencesGroup({
            title: 'Refresh',
            description: 'Failed checks always back off, and a rate limit from Claude is waited out.',
        });

        const refresh = new Adw.SpinRow({
            title: 'Refresh every (seconds)',
            subtitle: 'The normal pace between checks',
            adjustment: new Gtk.Adjustment({lower: 60, upper: 3600, step_increment: 30, page_increment: 300}),
        });
        settings.bind('refresh-interval', refresh, 'value', Gio.SettingsBindFlags.DEFAULT);
        group.add(refresh);

        group.add(switchRow(settings, 'adaptive-refresh', 'Adapt to activity',
            'Check up to 4× as often near a limit or while usage climbs, and up to 4× less often when nothing changes or you’re away. Never more than once a minute.'));

        return group;
    }

    _localGroup(settings) {
        const group = new Adw.PreferencesGroup({
            title: 'Claude Code usage',
            description: 'Token counts are read from Claude Code’s logs in the Claude Code folder. Only token counts, model names and project folder names are kept, never prompts or code, and nothing leaves this computer. Costs are estimates at API list prices.',
        });
        group.add(switchRow(settings, 'local-analytics', 'Usage by project and model',
            'Show tokens and estimated cost for today or the last 7 days in the menu'));
        return group;
    }

    _notificationGroup(window, settings) {
        const group = new Adw.PreferencesGroup({title: 'Notifications'});

        group.add(switchRow(settings, 'notifications-enabled', 'Usage alerts',
            'Notify when the session or weekly limit crosses a threshold'));

        const current = () => settings.get_value('notify-thresholds').deepUnpack().join(', ');
        const row = new Adw.EntryRow({
            title: 'Thresholds (%)',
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

        const resetRow = switchRow(settings, 'notify-reset', 'Reset alerts',
            'Notify when a limit resets after passing your lowest threshold');
        settings.bind('notifications-enabled', resetRow, 'sensitive', Gio.SettingsBindFlags.GET);
        group.add(resetRow);

        return group;
    }
}
