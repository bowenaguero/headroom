// SPDX-License-Identifier: MIT

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Pango from 'gi://Pango';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';

import {UsageClient} from './lib/api.js';
import {
    crossedThresholds, elapsedFraction, forecast, formatAgo, formatCountdown,
    formatMoney, primaryWindow, severity,
} from './lib/usage.js';
import {IconButton, Meter, Ring} from './lib/widgets.js';

const SESSION_HOURS = 5;
const WEEK_HOURS = 7 * 24;
const HERO_RING = 112;
const PANEL_RING = 15;
const METER_WIDTH = 150;
// Retry sooner than the normal interval after a failure, but not too often.
const ERROR_RETRY_SECONDS = 60;
const USAGE_PAGE = 'https://claude.ai/settings/usage';

const SEVERITY_CLASSES = ['ok', 'warn', 'high', 'critical'].map(s => `headroom-${s}`);

function box(vertical, params = {}) {
    const b = new St.BoxLayout(params);
    // St.BoxLayout gained `orientation` in GNOME 48 and deprecated `vertical`.
    if (b.orientation !== undefined)
        b.orientation = vertical ? Clutter.Orientation.VERTICAL : Clutter.Orientation.HORIZONTAL;
    else
        b.vertical = vertical;
    return b;
}

function label(text, styleClass, params = {}) {
    const l = new St.Label({text, style_class: styleClass, y_align: Clutter.ActorAlign.CENTER, ...params});
    l.clutter_text.ellipsize = Pango.EllipsizeMode.NONE;
    return l;
}

function setSeverity(actor, percent) {
    for (const c of SEVERITY_CLASSES)
        actor.remove_style_class_name(c);
    if (percent !== null && percent !== undefined)
        actor.add_style_class_name(`headroom-${severity(percent)}`);
}

function capitalize(s) {
    return s ? s[0].toUpperCase() + s.slice(1) : s;
}

/** One line in the weekly list: name, meter, value. */
class LimitRow {
    constructor(name) {
        this.actor = box(false, {style_class: 'headroom-limit-row', x_expand: true});
        this._name = label(name, 'headroom-limit-name');
        this.meter = new Meter(METER_WIDTH, 6);
        this._value = label('', 'headroom-limit-value', {x_align: Clutter.ActorAlign.END, x_expand: true});
        this.actor.add_child(this._name);
        this.actor.add_child(this.meter);
        this.actor.add_child(this._value);
    }

    update({name, percent, elapsed, text, colors}) {
        if (name)
            this._name.text = name;
        this._value.text = text;
        this.meter.set(percent / 100, elapsed);
        setSeverity(this.meter.fill, colors ? percent : null);
    }
}

const HeadroomIndicator = GObject.registerClass(
class HeadroomIndicator extends PanelMenu.Button {
    _init(extension) {
        super._init(0.5, 'Headroom');
        this._extension = extension;
        this._settings = extension.getSettings();
        this._interface = new Gio.Settings({schema_id: 'org.gnome.desktop.interface'});
        this._client = new UsageClient(this._settings);
        this._cancellable = null;
        this._timeoutId = 0;
        this._lastPercents = new Map();
        this._result = null;
        this._error = null;
        this._updatedAt = null;
        this._busy = false;
        this._limitRows = new Map();

        this._buildPanel();
        this._buildMenu();

        this._settingsChangedId = this._settings.connect('changed', (_s, key) => {
            if (['auth-source', 'claude-config-dir', 'session-key-revision'].includes(key)) {
                this._lastPercents.clear();
                this.refresh();
            } else if (key === 'refresh-interval') {
                this._schedule(this._settings.get_uint('refresh-interval'));
            } else {
                this._render(false);
            }
        });
        this._clockFormatId = this._interface.connect('changed::clock-format', () => this._render(false));

        this._menuOpenId = this.menu.connect('open-state-changed', (_m, open) => {
            if (open) {
                this._render(false);
                this._playOpenAnimation();
            }
        });

        this.refresh();
    }

    // --- Panel -----------------------------------------------------------

    _buildPanel() {
        const panelBox = box(false, {style_class: 'panel-status-menu-box headroom-panel'});
        this._panelRing = new Ring({
            style_class: 'headroom-panel-ring',
            width: PANEL_RING,
            height: PANEL_RING,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._panelLabel = label('', 'headroom-panel-label');
        panelBox.add_child(this._panelRing);
        panelBox.add_child(this._panelLabel);
        this.add_child(panelBox);
    }

    // --- Menu ------------------------------------------------------------

    _buildMenu() {
        this.menu.box.add_style_class_name('headroom-menu');

        // The card goes straight into the menu box rather than a menu item,
        // so it is not styled as an inactive row.
        const card = box(true, {style_class: 'headroom-card', x_expand: true});
        this.menu.box.add_child(card);

        // Header
        const header = box(false, {style_class: 'headroom-header'});
        header.add_child(label('Headroom', 'headroom-wordmark'));
        this._planPill = label('', 'headroom-pill');
        header.add_child(this._planPill);
        header.add_child(new St.Widget({x_expand: true}));
        this._refreshButton = new IconButton('view-refresh-symbolic', 'Refresh');
        this._refreshButton.connect('clicked', () => this.refresh());
        header.add_child(this._refreshButton);
        const prefsButton = new IconButton('emblem-system-symbolic', 'Preferences');
        prefsButton.connect('clicked', () => this._openPreferences());
        header.add_child(prefsButton);
        card.add_child(header);

        // Hero: the window that matters most right now.
        this._hero = box(false, {style_class: 'headroom-hero'});
        const ringStack = new St.Widget({layout_manager: new Clutter.BinLayout(), style_class: 'headroom-hero-ring-stack'});
        this._heroRing = new Ring({style_class: 'headroom-hero-ring', width: HERO_RING, height: HERO_RING});
        ringStack.add_child(this._heroRing);
        const center = box(true, {x_align: Clutter.ActorAlign.CENTER, y_align: Clutter.ActorAlign.CENTER});
        this._heroValue = label('', 'headroom-hero-value', {x_align: Clutter.ActorAlign.CENTER});
        this._heroUnit = label('', 'headroom-hero-unit', {x_align: Clutter.ActorAlign.CENTER});
        center.add_child(this._heroValue);
        center.add_child(this._heroUnit);
        ringStack.add_child(center);
        this._hero.add_child(ringStack);

        const info = box(true, {style_class: 'headroom-hero-info', y_align: Clutter.ActorAlign.CENTER, x_expand: true});
        this._heroEyebrow = label('', 'headroom-eyebrow');
        this._heroReset = label('', 'headroom-hero-reset');
        this._heroResetAt = label('', 'headroom-dim');
        this._chip = label('', 'headroom-chip', {x_align: Clutter.ActorAlign.START});
        info.add_child(this._heroEyebrow);
        info.add_child(this._heroReset);
        info.add_child(this._heroResetAt);
        info.add_child(this._chip);
        this._hero.add_child(info);
        card.add_child(this._hero);

        // Message state: not signed in, offline, first load.
        this._message = box(true, {style_class: 'headroom-message', x_expand: true});
        this._messageIcon = new St.Icon({style_class: 'headroom-message-icon', x_align: Clutter.ActorAlign.CENTER});
        this._messageTitle = label('', 'headroom-message-title', {x_align: Clutter.ActorAlign.CENTER});
        this._messageBody = label('', 'headroom-message-body', {x_align: Clutter.ActorAlign.FILL, x_expand: true});
        this._messageBody.clutter_text.ellipsize = Pango.EllipsizeMode.NONE;
        this._messageBody.clutter_text.line_wrap = true;
        this._messageBody.clutter_text.set_line_alignment(1); // PANGO_ALIGN_CENTER
        this._messageButton = new St.Button({style_class: 'headroom-message-button button', x_align: Clutter.ActorAlign.CENTER, can_focus: true});
        this._messageButton.connect('clicked', () => this._messageAction?.());
        this._message.add_child(this._messageIcon);
        this._message.add_child(this._messageTitle);
        this._message.add_child(this._messageBody);
        this._message.add_child(this._messageButton);
        card.add_child(this._message);

        // Weekly limits and extra usage.
        this._details = box(true, {style_class: 'headroom-details'});
        const weeklyHead = box(false, {style_class: 'headroom-section-head'});
        weeklyHead.add_child(label('WEEKLY LIMITS', 'headroom-section-title'));
        weeklyHead.add_child(new St.Widget({x_expand: true}));
        this._weeklyReset = label('', 'headroom-dim');
        weeklyHead.add_child(this._weeklyReset);
        this._details.add_child(weeklyHead);
        this._limitsBox = box(true, {style_class: 'headroom-limits'});
        this._details.add_child(this._limitsBox);

        this._extraHead = box(false, {style_class: 'headroom-section-head'});
        this._extraHead.add_child(label('EXTRA USAGE', 'headroom-section-title'));
        this._details.add_child(this._extraHead);
        this._extraRow = new LimitRow('This month');
        this._details.add_child(this._extraRow.actor);
        card.add_child(this._details);

        // Footer
        const footer = box(false, {style_class: 'headroom-footer'});
        this._statusDot = new St.Widget({style_class: 'headroom-status-dot', y_align: Clutter.ActorAlign.CENTER});
        this._footerText = label('', 'headroom-dim');
        footer.add_child(this._statusDot);
        footer.add_child(this._footerText);
        footer.add_child(new St.Widget({x_expand: true}));
        const link = new St.Button({style_class: 'headroom-link', label: 'Usage page', can_focus: true});
        link.connect('clicked', () => {
            this.menu.close();
            Gio.AppInfo.launch_default_for_uri_async(USAGE_PAGE, null, null, null);
        });
        footer.add_child(link);
        card.add_child(footer);
    }

    _openPreferences() {
        this.menu.close();
        this._extension.openPreferences();
    }

    _limitRow(key, name) {
        let row = this._limitRows.get(key);
        if (!row) {
            row = new LimitRow(name);
            this._limitRows.set(key, row);
            this._limitsBox.add_child(row.actor);
        }
        return row;
    }

    // --- Data ------------------------------------------------------------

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
        this._setBusy(true);

        let nextIn = this._settings.get_uint('refresh-interval');
        try {
            const result = await this._client.fetch(cancellable);
            if (cancellable.is_cancelled())
                return;
            this._result = result;
            this._error = null;
            this._updatedAt = new Date();
            this._maybeNotify(result.usage);
        } catch (e) {
            if (cancellable.is_cancelled() || e?.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED))
                return;
            this._error = e;
            if (e?.name !== 'UsageError')
                console.error(`Headroom: refresh failed: ${e}`);
            // Credential problems need the user; network blips do not.
            if (!e?.auth)
                nextIn = Math.min(nextIn, ERROR_RETRY_SECONDS);
        } finally {
            if (this._cancellable === cancellable) {
                this._cancellable = null;
                this._setBusy(false);
                if (this._settings)
                    this._schedule(nextIn);
            }
        }
        this._render(true);
    }

    _setBusy(busy) {
        this._busy = busy;
        this._refreshButton?.setBusy(busy);
    }

    _maybeNotify(usage) {
        if (!this._settings.get_boolean('notifications-enabled'))
            return;
        const thresholds = this._settings.get_value('notify-thresholds').deepUnpack();
        const windows = [
            ['session', 'session', usage.session],
            ['weekly', 'weekly limit', usage.weekly],
        ];
        for (const [key, name, window] of windows) {
            if (!window)
                continue;
            const crossed = crossedThresholds(this._lastPercents.get(key) ?? null, window.percent, thresholds);
            // The first reading only sets the baseline, so logging in at 80%
            // does not raise an alert for something already known.
            if (crossed.length && this._lastPercents.has(key)) {
                const top = crossed[crossed.length - 1];
                const left = Math.max(0, 100 - Math.round(window.percent));
                const when = formatCountdown(window.resetsAt);
                Main.notify(`Claude ${name}: ${left}% left`,
                    `You've used ${top}% of your ${name}.${when ? ` It resets in ${when}.` : ''}`);
            }
            this._lastPercents.set(key, window.percent);
        }
    }

    // --- Rendering -------------------------------------------------------

    _formatClock(date) {
        if (!date)
            return '';
        const dt = GLib.DateTime.new_from_unix_local(Math.floor(date.getTime() / 1000));
        const h24 = this._interface.get_string('clock-format') === '24h';
        const time = dt.format(h24 ? '%H:%M' : '%-l:%M %p');
        const hoursAway = (date.getTime() - Date.now()) / 3600e3;
        return hoursAway > 20 ? `${dt.format('%a')} ${time}` : time;
    }

    _render(animate) {
        if (!this._settings)
            return;
        const showRemaining = this._settings.get_boolean('show-remaining');
        const colors = this._settings.get_boolean('color-indicator');
        const mode = this._settings.get_string('panel-mode');
        const usage = this._result?.usage ?? null;
        const primary = primaryWindow(usage);
        const hours = primary?.label === 'Session' ? SESSION_HOURS : WEEK_HOURS;
        const shown = p => (showRemaining ? Math.max(0, 100 - p) : p);

        // Panel
        this._panelRing.visible = mode !== 'percent';
        this._panelLabel.visible = mode !== 'icon';
        if (primary) {
            this._panelLabel.text = `${Math.round(shown(primary.percent))}%`;
            this._panelRing.setValue(primary.percent / 100, animate);
            const sev = colors && primary.percent >= 75 ? primary.percent : null;
            setSeverity(this._panelRing, sev);
            setSeverity(this._panelLabel, sev);
        } else {
            this._panelLabel.text = this._error ? '!' : '';
            this._panelRing.setValue(0, false);
            setSeverity(this._panelRing, null);
            setSeverity(this._panelLabel, null);
        }

        // Header
        const plan = this._result?.plan;
        this._planPill.visible = Boolean(plan);
        this._planPill.text = plan ? capitalize(plan) : '';

        // Hero or message
        const message = this._messageFor(primary);
        this._message.visible = Boolean(message);
        this._hero.visible = !message;
        this._details.visible = Boolean(usage) && !message;
        if (message) {
            this._messageIcon.icon_name = message.icon;
            this._messageTitle.text = message.title;
            this._messageBody.text = message.body;
            this._messageBody.visible = Boolean(message.body);
            this._messageButton.visible = Boolean(message.action);
            this._messageButton.label = message.action ?? '';
            this._messageAction = message.onAction;
        } else {
            this._renderHero(primary, hours, {showRemaining, colors, animate});
            this._renderDetails(usage, primary, {showRemaining, colors});
        }

        // Footer
        const stale = Boolean(this._error) && Boolean(usage);
        this._statusDot.style_class = `headroom-status-dot ${this._error ? 'headroom-status-error' : 'headroom-status-live'}`;
        const parts = [];
        if (stale)
            parts.push('Offline, showing last reading');
        else if (this._updatedAt)
            parts.push(`Updated ${formatAgo(this._updatedAt)}`);
        else if (this._error?.auth)
            parts.push('Not signed in');
        else
            parts.push(this._busy ? 'Checking…' : 'Not updated yet');
        if (this._result?.source)
            parts.push(this._result.source);
        this._footerText.text = parts.join(' · ');
    }

    _messageFor(primary) {
        if (primary)
            return null;
        if (this._error?.auth) {
            return {
                icon: 'dialog-password-symbolic',
                title: 'Sign in to see your usage',
                body: this._error.message,
                action: 'Open Preferences',
                onAction: () => this._openPreferences(),
            };
        }
        if (this._error) {
            return {
                icon: 'network-offline-symbolic',
                title: 'Can’t reach Claude right now',
                body: this._error.message,
                action: 'Try Again',
                onAction: () => this.refresh(),
            };
        }
        if (this._result) {
            return {
                icon: 'face-smile-big-symbolic',
                title: 'No limits to show',
                body: 'Your plan didn’t report any usage windows.',
            };
        }
        return {
            icon: 'content-loading-symbolic',
            title: 'Checking your usage…',
            body: '',
        };
    }

    _renderHero(primary, hours, {showRemaining, colors, animate}) {
        const left = Math.max(0, 100 - primary.percent);
        this._heroValue.text = `${Math.round(showRemaining ? left : primary.percent)}%`;
        this._heroUnit.text = showRemaining ? 'left' : 'used';
        this._heroRing.setValue(primary.percent / 100, animate);
        this._heroRing.marker = elapsedFraction(primary.resetsAt, hours) ?? -1;
        setSeverity(this._heroRing, colors ? primary.percent : 0);

        this._heroEyebrow.text = primary.label === 'Session' ? 'CURRENT SESSION' : 'THIS WEEK';
        const countdown = formatCountdown(primary.resetsAt);
        this._heroReset.text = countdown === 'now' ? 'Resets now' : countdown ? `Resets in ${countdown}` : '';
        this._heroResetAt.text = primary.resetsAt ? `at ${this._formatClock(primary.resetsAt)}` : '';
        this._heroResetAt.visible = Boolean(primary.resetsAt);

        const f = forecast(primary, hours);
        this._chip.visible = Boolean(f);
        if (f) {
            const text = {
                limited: 'Limit reached',
                hot: f.hitsLimitAt ? `Runs out in ~${formatCountdown(f.hitsLimitAt)} at this pace` : '',
                steady: 'On pace to last',
                cool: 'Plenty of headroom',
            }[f.state];
            this._chip.text = text;
            this._chip.style_class = `headroom-chip headroom-chip-${f.state}`;
        }
    }

    _renderDetails(usage, primary, {showRemaining, colors}) {
        const fmt = p => (showRemaining
            ? `${Math.round(Math.max(0, 100 - p))}% left`
            : `${Math.round(p)}%`);
        const seen = new Set();

        // Skip the all-models row when the hero already shows the week.
        if (usage.weekly && primary.label !== 'Weekly') {
            seen.add('all');
            this._limitRow('all', 'All models').update({
                percent: usage.weekly.percent,
                elapsed: elapsedFraction(usage.weekly.resetsAt, WEEK_HOURS),
                text: fmt(usage.weekly.percent),
                colors,
            });
        }
        if (this._settings.get_boolean('show-models')) {
            for (const m of usage.models) {
                seen.add(m.key);
                this._limitRow(m.key, m.label).update({
                    name: m.label,
                    percent: m.percent,
                    elapsed: elapsedFraction(m.resetsAt, WEEK_HOURS),
                    text: fmt(m.percent),
                    colors,
                });
            }
        }
        for (const [key, row] of this._limitRows)
            row.actor.visible = seen.has(key);

        const weeklyVisible = seen.size > 0;
        this._limitsBox.visible = weeklyVisible;
        this._limitsBox.get_previous_sibling().visible = weeklyVisible;
        const weeklyReset = usage.weekly?.resetsAt ?? usage.models[0]?.resetsAt ?? null;
        this._weeklyReset.text = weeklyReset ? `Resets ${this._formatClock(weeklyReset)}` : '';

        const extra = usage.extra;
        this._extraHead.visible = Boolean(extra);
        this._extraRow.actor.visible = Boolean(extra);
        if (extra) {
            const pct = extra.limit ? (extra.used / extra.limit) * 100 : 0;
            this._extraRow.update({
                percent: pct,
                elapsed: null,
                text: extra.limit
                    ? `${formatMoney(extra.used, extra.currency)} of ${formatMoney(extra.limit, extra.currency)}`
                    : formatMoney(extra.used, extra.currency),
                colors,
            });
            this._extraRow.meter.visible = Boolean(extra.limit);
        }

        this._details.visible = weeklyVisible || Boolean(extra);
    }

    _playOpenAnimation() {
        if (!this._hero.visible)
            return;
        // Start from empty, then fill once the menu is mapped (easing an
        // unmapped actor jumps straight to the end).
        const target = this._heroRing.value;
        this._heroRing.setValue(0, false);
        const meters = [...this._limitRows.values(), this._extraRow]
            .filter(row => row.actor.visible)
            .map(row => row.meter);
        const widths = meters.map(m => m.fill.width);
        meters.forEach(m => (m.fill.width = 0));

        if (this._openAnimId)
            GLib.source_remove(this._openAnimId);
        this._openAnimId = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            this._openAnimId = 0;
            this._heroRing.setValue(target, true);
            meters.forEach((m, i) => m.easeFillTo(widths[i]));
            return GLib.SOURCE_REMOVE;
        });
    }

    destroy() {
        if (this._openAnimId) {
            GLib.source_remove(this._openAnimId);
            this._openAnimId = 0;
        }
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
        if (this._clockFormatId) {
            this._interface.disconnect(this._clockFormatId);
            this._clockFormatId = 0;
        }
        if (this._menuOpenId) {
            this.menu.disconnect(this._menuOpenId);
            this._menuOpenId = 0;
        }
        this._client?.destroy();
        this._client = null;
        this._settings = null;
        this._interface = null;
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
