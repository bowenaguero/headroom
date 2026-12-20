// SPDX-License-Identifier: MIT

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';

import {UsageClient} from './lib/api.js';
import {
    crossedThresholds, elapsedFraction, formatCountdown, formatMoney,
    formatPercent, primaryWindow, severity,
} from './lib/usage.js';

const BAR_WIDTH = 240;
const BAR_HEIGHT = 6;
const SESSION_HOURS = 5;
const WEEK_HOURS = 7 * 24;
// Retry sooner than the normal interval after a failure, but not too often.
const ERROR_RETRY_SECONDS = 60;

const SEVERITY_CLASSES = ['ok', 'warn', 'high', 'critical'].map(s => `headroom-${s}`);

function vbox(params = {}) {
    const box = new St.BoxLayout(params);
    // St.BoxLayout gained `orientation` in GNOME 48 and deprecated `vertical`.
    if (box.orientation !== undefined)
        box.orientation = Clutter.Orientation.VERTICAL;
    else
        box.vertical = true;
    return box;
}

function setSeverityClass(actor, percent, enabled) {
    for (const c of SEVERITY_CLASSES)
        actor.remove_style_class_name(c);
    if (enabled && percent !== null)
        actor.add_style_class_name(`headroom-${severity(percent)}`);
}

/** One labelled usage bar in the popup. */
const UsageRow = GObject.registerClass(
class UsageRow extends PopupMenu.PopupBaseMenuItem {
    _init(title) {
        super._init({reactive: false, can_focus: false, style_class: 'headroom-row'});

        const box = vbox({x_expand: true, style_class: 'headroom-row-box'});
        this.add_child(box);

        const header = new St.BoxLayout({x_expand: true});
        this._title = new St.Label({text: title, style_class: 'headroom-row-title', x_expand: true});
        this._value = new St.Label({style_class: 'headroom-row-value'});
        header.add_child(this._title);
        header.add_child(this._value);
        box.add_child(header);

        this._track = new St.Widget({
            style_class: 'headroom-bar-track',
            layout_manager: new Clutter.FixedLayout(),
            width: BAR_WIDTH,
            height: BAR_HEIGHT,
        });
        this._fill = new St.Widget({style_class: 'headroom-bar-fill', height: BAR_HEIGHT, width: 0});
        this._marker = new St.Widget({style_class: 'headroom-bar-marker', height: BAR_HEIGHT + 4, width: 2, y: -2});
        this._track.add_child(this._fill);
        this._track.add_child(this._marker);
        box.add_child(this._track);

        this._detail = new St.Label({style_class: 'headroom-row-detail'});
        box.add_child(this._detail);
    }

    /**
     * @param {{percent: number, resetsAt: Date|null}} window usage window
     * @param {number|null} windowHours window length, for the pace marker
     * @param {{showRemaining: boolean, colors: boolean}} opts display options
     */
    update(window, windowHours, opts) {
        const pct = Math.min(100, Math.max(0, window.percent));
        this._value.text = opts.showRemaining
            ? `${formatPercent(window.percent, true)} left`
            : `${formatPercent(window.percent)} used`;
        this._fill.width = Math.round(BAR_WIDTH * pct / 100);
        setSeverityClass(this._fill, window.percent, opts.colors);

        const elapsed = windowHours ? elapsedFraction(window.resetsAt, windowHours) : null;
        if (elapsed === null) {
            this._marker.hide();
        } else {
            this._marker.show();
            this._marker.x = Math.min(BAR_WIDTH - 2, Math.round(BAR_WIDTH * elapsed));
            // Ahead of pace means more used than time elapsed.
            this._marker.style_class = pct / 100 > elapsed + 0.05
                ? 'headroom-bar-marker headroom-marker-ahead'
                : 'headroom-bar-marker';
        }

        const countdown = formatCountdown(window.resetsAt);
        this._detail.text = countdown
            ? (countdown === 'now' ? 'Resets now' : `Resets in ${countdown}`)
            : '';
        this._detail.visible = Boolean(countdown);
    }
});

const HeadroomIndicator = GObject.registerClass(
class HeadroomIndicator extends PanelMenu.Button {
    _init(extension) {
        super._init(0.5, 'Headroom');
        this._extension = extension;
        this._settings = extension.getSettings();
        this._client = new UsageClient(this._settings);
        this._cancellable = null;
        this._timeoutId = 0;
        this._lastPercents = new Map();
        this._lastResult = null;
        this._lastError = null;
        this._lastUpdated = null;

        const panelBox = new St.BoxLayout({style_class: 'panel-status-menu-box headroom-panel'});
        this._icon = new St.Icon({
            gicon: Gio.icon_new_for_string(`${extension.path}/icons/headroom-symbolic.svg`),
            style_class: 'system-status-icon',
        });
        this._label = new St.Label({
            text: '…',
            y_align: Clutter.ActorAlign.CENTER,
            style_class: 'headroom-panel-label',
        });
        panelBox.add_child(this._icon);
        panelBox.add_child(this._label);
        this.add_child(panelBox);

        this._buildMenu();

        this._settingsChangedId = this._settings.connect('changed', (_s, key) => {
            if (['auth-source', 'claude-config-dir', 'session-key-revision'].includes(key)) {
                this._lastPercents.clear();
                this.refresh();
            } else if (key === 'refresh-interval') {
                this._schedule(this._settings.get_uint('refresh-interval'));
            } else {
                this._render();
            }
        });

        this._menuOpenId = this.menu.connect('open-state-changed', (_m, open) => {
            // Keep countdowns fresh while the menu is open.
            if (open)
                this._render();
        });

        this.refresh();
    }

    _buildMenu() {
        this._headerItem = new PopupMenu.PopupMenuItem('', {reactive: false, can_focus: false});
        this._headerItem.label.style_class = 'headroom-header';
        this.menu.addMenuItem(this._headerItem);

        this._errorItem = new PopupMenu.PopupMenuItem('', {reactive: false, can_focus: false});
        this._errorItem.label.style_class = 'headroom-error';
        this._errorItem.label.clutter_text.line_wrap = true;
        this.menu.addMenuItem(this._errorItem);

        this._sessionRow = new UsageRow('Current session (5 hours)');
        this._weeklyRow = new UsageRow('Weekly limit (all models)');
        this.menu.addMenuItem(this._sessionRow);
        this.menu.addMenuItem(this._weeklyRow);

        this._modelSection = new PopupMenu.PopupMenuSection();
        this.menu.addMenuItem(this._modelSection);

        this._extraItem = new PopupMenu.PopupMenuItem('', {reactive: false, can_focus: false});
        this._extraItem.label.style_class = 'headroom-row-detail';
        this.menu.addMenuItem(this._extraItem);

        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

        this._footerItem = new PopupMenu.PopupMenuItem('', {reactive: false, can_focus: false});
        this._footerItem.label.style_class = 'headroom-footer';
        this.menu.addMenuItem(this._footerItem);

        const refreshItem = new PopupMenu.PopupImageMenuItem('Refresh now', 'view-refresh-symbolic');
        refreshItem.connect('activate', () => this.refresh());
        this.menu.addMenuItem(refreshItem);

        const usagePage = new PopupMenu.PopupImageMenuItem('Open usage page', 'web-browser-symbolic');
        usagePage.connect('activate', () => {
            Gio.AppInfo.launch_default_for_uri_async('https://claude.ai/settings/usage', null, null, null);
        });
        this.menu.addMenuItem(usagePage);

        const prefsItem = new PopupMenu.PopupImageMenuItem('Preferences', 'preferences-system-symbolic');
        prefsItem.connect('activate', () => this._extension.openPreferences());
        this.menu.addMenuItem(prefsItem);
    }

    _schedule(seconds) {
        if (this._timeoutId)
            GLib.source_remove(this._timeoutId);
        this._timeoutId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, Math.max(30, seconds), () => {
            this._timeoutId = 0;
            this.refresh();
            return GLib.SOURCE_REMOVE;
        });
    }

    async refresh() {
        this._cancellable?.cancel();
        const cancellable = new Gio.Cancellable();
        this._cancellable = cancellable;

        let nextIn = this._settings.get_uint('refresh-interval');
        try {
            const result = await this._client.fetch(cancellable);
            if (cancellable.is_cancelled())
                return;
            this._lastResult = result;
            this._lastError = null;
            this._lastUpdated = new Date();
            this._maybeNotify(result.usage);
        } catch (e) {
            if (cancellable.is_cancelled() || e?.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED))
                return;
            this._lastError = e;
            if (e?.name !== 'UsageError')
                console.error(`Headroom: refresh failed: ${e}`);
            // Credential problems need the user; network blips do not.
            if (!e?.auth)
                nextIn = Math.min(nextIn, ERROR_RETRY_SECONDS);
        } finally {
            if (this._cancellable === cancellable) {
                this._cancellable = null;
                if (this._settings)
                    this._schedule(nextIn);
            }
        }
        this._render();
    }

    _maybeNotify(usage) {
        if (!this._settings.get_boolean('notifications-enabled'))
            return;
        const thresholds = this._settings.get_value('notify-thresholds').deepUnpack();
        const windows = [
            ['session', 'Current session', usage.session],
            ['weekly', 'Weekly limit', usage.weekly],
        ];
        for (const [key, title, window] of windows) {
            if (!window)
                continue;
            const crossed = crossedThresholds(this._lastPercents.get(key) ?? null, window.percent, thresholds);
            // Skip alerts on the very first reading: they would only repeat
            // what the user already knows after logging in.
            if (crossed.length && this._lastPercents.has(key)) {
                const top = crossed[crossed.length - 1];
                const when = formatCountdown(window.resetsAt);
                Main.notify(`Claude ${title.toLowerCase()} at ${top}%`,
                    when ? `${title} resets in ${when}.` : `${title} is at ${Math.round(window.percent)}%.`);
            }
            this._lastPercents.set(key, window.percent);
        }
    }

    _render() {
        if (!this._settings)
            return;
        const showRemaining = this._settings.get_boolean('show-remaining');
        const colors = this._settings.get_boolean('color-indicator');
        const mode = this._settings.get_string('panel-mode');
        const opts = {showRemaining, colors};

        this._icon.visible = mode !== 'percent';
        this._label.visible = mode !== 'icon';

        const usage = this._lastResult?.usage ?? null;
        const primary = primaryWindow(usage);

        if (primary) {
            this._label.text = formatPercent(primary.percent, showRemaining);
            setSeverityClass(this._label, primary.percent, colors);
            setSeverityClass(this._icon, primary.percent, colors && mode === 'icon');
        } else {
            this._label.text = this._lastError ? '!' : '…';
            setSeverityClass(this._label, null, false);
            setSeverityClass(this._icon, null, false);
        }

        // Header: plan and source.
        const plan = this._lastResult?.plan;
        const source = this._lastResult?.source;
        this._headerItem.label.text = ['Claude usage', plan && `${plan[0].toUpperCase()}${plan.slice(1)} plan`]
            .filter(Boolean).join(' · ');

        this._errorItem.visible = Boolean(this._lastError);
        if (this._lastError)
            this._errorItem.label.text = this._lastError.message ?? String(this._lastError);

        this._sessionRow.visible = Boolean(usage?.session);
        if (usage?.session)
            this._sessionRow.update(usage.session, SESSION_HOURS, opts);

        this._weeklyRow.visible = Boolean(usage?.weekly);
        if (usage?.weekly)
            this._weeklyRow.update(usage.weekly, WEEK_HOURS, opts);

        this._modelSection.removeAll();
        if (usage && this._settings.get_boolean('show-models')) {
            for (const model of usage.models) {
                const row = new UsageRow(`${model.label} weekly`);
                this._modelSection.addMenuItem(row);
                row.update(model, WEEK_HOURS, opts);
            }
        }

        const extra = usage?.extra;
        this._extraItem.visible = Boolean(extra);
        if (extra) {
            this._extraItem.label.text = extra.limit
                ? `Extra usage: ${formatMoney(extra.used, extra.currency)} of ${formatMoney(extra.limit, extra.currency)} this month`
                : `Extra usage: ${formatMoney(extra.used, extra.currency)} this month`;
        }

        const parts = [];
        if (source)
            parts.push(`Via ${source}`);
        if (this._lastUpdated) {
            const time = GLib.DateTime.new_from_unix_local(Math.floor(this._lastUpdated.getTime() / 1000));
            parts.push(`updated ${time.format('%H:%M')}`);
        }
        this._footerItem.label.text = parts.join(' · ') || 'Not updated yet';
    }

    destroy() {
        this._cancellable?.cancel();
        this._cancellable = null;
        if (this._timeoutId) {
            GLib.source_remove(this._timeoutId);
            this._timeoutId = 0;
        }
        if (this._settingsChangedId) {
            this._settings.disconnect(this._settingsChangedId);
            this._settingsChangedId = 0;
        }
        if (this._menuOpenId) {
            this.menu.disconnect(this._menuOpenId);
            this._menuOpenId = 0;
        }
        this._client?.destroy();
        this._client = null;
        this._settings = null;
        super.destroy();
    }
});

export default class HeadroomExtension extends Extension {
    enable() {
        this._indicator = new HeadroomIndicator(this);
        Main.panel.addToStatusArea(this.uuid, this._indicator);
    }

    disable() {
        this._indicator?.destroy();
        this._indicator = null;
    }
}
