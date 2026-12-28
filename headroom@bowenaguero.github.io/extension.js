// SPDX-License-Identifier: MIT

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Meta from 'gi://Meta';
import Pango from 'gi://Pango';
import Shell from 'gi://Shell';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';

import {activityRows, folderName, panelActivity} from './lib/activity.js';
import {ActivityStore, claudeFolder} from './lib/activityStore.js';
import {UsageClient} from './lib/api.js';
import {contextNote} from './lib/context.js';
import {loadGeist} from './lib/fonts.js';
import {accumulateScroll, cycleChoice, panelChoices, resolvePanelChoice} from './lib/panel.js';
import {emptyHistory, formatRate, recordSample, samplesFor, sparklineSegments, windowRate} from './lib/history.js';
import {LocalLogScanner, projectDirs} from './lib/localLogs.js';
import {formatCost, formatTokens, rangeStart} from './lib/localUsage.js';
import {
    errorInterval, initialState, nextInterval, observe, observeFailure, slowestInterval,
} from './lib/polling.js';
import {HistoryStore} from './lib/store.js';
import {
    crossedThresholds, dailyBudget, elapsedFraction, forecast, formatAgo, formatCountdown,
    formatMoney, formatMoneyCompact, formatSpendRate, monthHours, monthlyWindow, primaryWindow, severity, shouldNotifyReset, tightestWeekly,
} from './lib/usage.js';
import {sessionWindow} from './lib/windows.js';
import {ActivityIcon, IconButton, Meter, Ring, Sparkline} from './lib/widgets.js';

const SESSION_HOURS = 5;
const WEEK_HOURS = 7 * 24;
const METER_WIDTH = 124;
// Leaves room for longer amounts, like "$1,234.50 of $2,000".
const SHORT_METER_WIDTH = 84;
// Readings further apart than this many refresh intervals are not joined by
// a line in the history chart (the computer slept or was offline).
const GAP_INTERVALS = 3;
// After the user comes back, wait this long before a catch-up check, so
// waking the screen does not compete with everything else waking up.
const RETURN_DELAY_SECONDS = 5;
const STATUS_PAGE = 'https://status.claude.com';
// Claude's status is read along with the usual checks, but no more often than
// this, or sooner when there is a reason to ask. A reading too old to trust is
// dropped.
const STATUS_SECONDS = 5 * 60;
const STATUS_SOON_SECONDS = 60;
const STATUS_STALE_SECONDS = 60 * 60;
const USAGE_PAGE = 'https://claude.ai/settings/usage';
// Claude Code usage: how many projects to list, the width of their bars, and
// how stale the numbers may get before opening the menu reads the logs again.
const LOCAL_PROJECTS = 3;
const LOCAL_RESCAN_MS = 30 * 1000;
const LOCAL_RANGES = [['today', 'Today'], ['week', '7 days']];
// Open Claude Code sessions listed in the menu.
const ACTIVITY_ROWS = 5;
// How often to update the timers, and to look for sessions that crashed.
const ACTIVITY_TICK_SECONDS = 1;
const ACTIVITY_CHECK_SECONDS = 15;
const MENU_SHORTCUT_KEY = 'toggle-menu-shortcut';

// How long the menu takes to fade between its pages.
const PAGE_MS = 150;
// How many models to list under the projects.
const LOCAL_MODELS = 3;
// A chart whose first reading is this far into the window says when it began.
const LATE_START = 0.1;

const SEVERITIES = ['ok', 'warn', 'high', 'critical'];

// When the menu was last opened, in seconds. Kept here because locking the
// screen turns the extension off, and what was seen should stay seen.
let activitySeenAt = 0;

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

function setSeverity(actor, percent, prefix = 'headroom-') {
    for (const s of SEVERITIES)
        actor.remove_style_class_name(`${prefix}${s}`);
    if (percent !== null && percent !== undefined)
        actor.add_style_class_name(`${prefix}${severity(percent)}`);
}

/**
 * Keeps the `headroom-light` class on `actor` while the shell theme is light
 * there. The stylesheet never sets the actor's own text color, so that color
 * still comes from the theme, and dark text means a light background.
 *
 * @param {St.Widget} actor the menu box or the top bar box
 */
function followColorScheme(actor) {
    actor.connect('style-changed', () => {
        const {red, green, blue} = actor.get_theme_node().get_foreground_color();
        if ((red + green + blue) / 3 < 128)
            actor.add_style_class_name('headroom-light');
        else
            actor.remove_style_class_name('headroom-light');
    });
}

function capitalize(s) {
    return s ? s[0].toUpperCase() + s.slice(1) : s;
}

/** A hairline between blocks, in line with the text. */
function rule() {
    return new St.Widget({style_class: 'headroom-rule', x_expand: true});
}

/** A titled part of the details page, with a few words or a control beside the title. */
class DetailGroup {
    constructor(title, aside = null) {
        this.actor = box(true, {style_class: 'headroom-group', visible: false});
        this._rule = rule();
        this.actor.add_child(this._rule);
        this.body = box(true, {style_class: 'headroom-group-body', x_expand: true});
        const line = box(false, {style_class: 'headroom-group-line', x_expand: true});
        this._title = label(title, 'headroom-group-title', {x_expand: true});
        line.add_child(this._title);
        this._meta = label('', 'headroom-meta');
        line.add_child(aside ?? this._meta);
        this.body.add_child(line);
        this.actor.add_child(this.body);
    }

    set meta(text) {
        this._meta.text = text;
    }

    set ruled(on) {
        this._rule.visible = on;
    }
}

/** A quiet line with a name and a value, and no bar. */
class TextRow {
    constructor() {
        this.actor = box(false, {style_class: 'headroom-text-row', x_expand: true});
        this._name = label('', 'headroom-meta', {x_expand: true});
        this._name.clutter_text.ellipsize = Pango.EllipsizeMode.END;
        this._value = label('', 'headroom-meta');
        this.actor.add_child(this._name);
        this.actor.add_child(this._value);
    }

    update(name, value) {
        this._name.text = name;
        this._value.text = value;
    }
}

/** One project in the Claude Code list: name, share of the cost, cost. */
class ProjectRow {
    constructor() {
        this.actor = box(false, {style_class: 'headroom-limit-row headroom-local-row', x_expand: true});
        this._name = new St.Label({style_class: 'headroom-limit-name', y_align: Clutter.ActorAlign.CENTER});
        this._name.clutter_text.ellipsize = Pango.EllipsizeMode.END;
        this.meter = new Meter(METER_WIDTH, 6);
        this.meter.fill.add_style_class_name('headroom-local-fill');
        this._value = label('', 'headroom-limit-value', {x_align: Clutter.ActorAlign.END, x_expand: true});
        this.actor.add_child(this._name);
        this.actor.add_child(this.meter);
        this.actor.add_child(this._value);
    }

    update({name, fraction, text}) {
        this._name.text = name;
        this._value.text = text;
        this.meter.set(fraction, null, false);
    }
}

/**
 * One Claude Code session: its mark and folder, then its state and time. A
 * cache about to expire is worth a second line; the rest is in the details.
 * A button while there is a window to bring forward.
 */
class ActivityRow {
    constructor(onActivate) {
        this.actor = new St.Button({x_expand: true});
        this.actor.connect('clicked', () => onActivate(this._window));
        const lines = box(true, {x_expand: true});
        const top = box(false, {style_class: 'headroom-activity-line', x_expand: true});
        this._icon = new ActivityIcon();
        this._name = new St.Label({style_class: 'headroom-activity-name', x_expand: true, y_align: Clutter.ActorAlign.CENTER});
        this._name.clutter_text.ellipsize = Pango.EllipsizeMode.END;
        this._state = label('', 'headroom-activity-state');
        this._time = label('', 'headroom-activity-time');
        // A column of its own, so the states line up whatever the time says.
        const time = new St.Bin({style_class: 'headroom-activity-clock', x_expand: false, child: this._time});
        this._time.set({x_expand: true, x_align: Clutter.ActorAlign.END});
        for (const child of [this._icon, this._name, this._state, time])
            top.add_child(child);
        this._note = label('', 'headroom-activity-note');
        lines.add_child(top);
        lines.add_child(this._note);
        this.actor.set_child(lines);
        this._window = null;
    }

    update({kind, name, label: state, time}, motion, note, window) {
        this._icon.set(kind, motion);
        this._name.text = name;
        this._state.text = state;
        this._time.text = time;
        this._time.visible = Boolean(time);
        this._note.visible = note.warn;
        this._note.text = capitalize(note.cache);
        this._window = window;
        this.actor.reactive = Boolean(window);
        this.actor.can_focus = Boolean(window);
        this.actor.accessible_name = [name, state, time, note.text, note.cache].filter(Boolean).join(', ');
        // Not assigned when unchanged, so that hover and focus styles stay put.
        const style = `headroom-activity-row headroom-activity-${kind}`;
        if (this._style !== style)
            this.actor.style_class = this._style = style;
    }
}

/** One limit: name, meter, value. */
class LimitRow {
    constructor(name) {
        this.actor = box(false, {style_class: 'headroom-limit-row', x_expand: true});
        // Long names are cut short rather than push the meters out of line.
        this._name = label(name, 'headroom-limit-name');
        this._name.clutter_text.ellipsize = Pango.EllipsizeMode.END;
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
        this.meter.setWidth(text.length > 14 ? SHORT_METER_WIDTH : METER_WIDTH);
        this.meter.set(percent / 100, elapsed);
        setSeverity(this.meter.fill, colors ? percent : null);
        // Values stay quiet until a limit runs high, then take its color.
        setSeverity(this._value, colors && percent >= 75 ? percent : null);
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
        this._poll = initialState();
        this._lastCheckAt = 0;
        this._idleMonitor = global.backend.get_core_idle_monitor();
        this._activeWatchId = 0;
        this._networkMonitor = Gio.NetworkMonitor.get_default();
        this._lastPercents = new Map();
        this._result = null;
        this._error = null;
        this._updatedAt = null;
        this._busy = false;
        this._scrollPending = 0;
        this._limitRows = new Map();
        this._history = emptyHistory();
        this._historyStore = new HistoryStore();
        this._localScanner = new LocalLogScanner(() => projectDirs(this._settings));
        this._localLedger = null;
        this._activityStore = new ActivityStore(extension.dir.resolve_relative_path('hooks/activity.sh'));
        this._sessions = [];
        this._activityTickId = 0;
        this._status = null;
        this._statusAt = 0;
        this._statusTriedAt = 0;
        this._statusCancellable = new Gio.Cancellable();
        this._historyLoaded = this._historyStore.load().then(h => {
            this._history = h;
        });

        this._buildPanel();
        loadGeist(this.create_pango_context().get_font_map(), extension.dir);
        this._buildMenu();

        this._settingsChangedId = this._settings.connect('changed', (_s, key) => {
            if (['auth-source', 'claude-config-dir', 'session-key-revision'].includes(key)) {
                // Another account's readings would read as a reset or a spike.
                this._lastPercents.clear();
                this._poll = initialState();
                this._history = emptyHistory();
                this._historyStore.save(this._history);
                this.refresh();
                if (key === 'claude-config-dir')
                    this._syncActivity();
            } else if (key === 'activity-enabled') {
                this._syncActivity();
            } else if (key.startsWith('activity-')) {
                this._renderActivity();
            } else if (key === 'local-analytics') {
                if (this._settings.get_boolean(key))
                    this._scanLocal();
                else
                    this._localScanner.reset();
                this._renderLocal();
            } else if (key === 'status-check') {
                this._status = null;
                this._statusTriedAt = 0;
                this._checkStatus();
                this._renderStatus();
            } else if (['refresh-interval', 'adaptive-refresh'].includes(key)) {
                this._replan();
            } else {
                this._render(false);
            }
        });
        this._clockFormatId = this._interface.connect('changed::clock-format', () => this._render(false));
        // Coming back online after a failure: check now instead of waiting
        // out the backoff.
        this._networkId = this._networkMonitor.connect('network-changed', (_m, available) => {
            if (available && this._error && !this._error.auth && this._mayCheckEarly())
                this._scheduleIn(RETURN_DELAY_SECONDS);
        });
        // A sleeping computer misses its scheduled checks, and the clock they
        // run on stops too, so the last reading may be older than it seems.
        this._sleepId = Gio.DBus.system.signal_subscribe(
            'org.freedesktop.login1', 'org.freedesktop.login1.Manager', 'PrepareForSleep',
            '/org/freedesktop/login1', null, Gio.DBusSignalFlags.NONE,
            (_c, _sender, _path, _iface, _signal, params) => {
                const [goingToSleep] = params.deepUnpack();
                if (goingToSleep || !this._mayCheckEarly())
                    return;
                this._lastCheckAt = 0;
                this._scheduleIn(RETURN_DELAY_SECONDS);
            });

        this._menuOpenId = this.menu.connect('open-state-changed', (_m, open) => {
            if (open)
                activitySeenAt = Date.now() / 1000;
            this._renderActivity();
            if (open) {
                this._checkStatus(STATUS_SOON_SECONDS);
                // A reply can reach a session's log after its last event.
                if (this._sessions.length)
                    this._loadActivity();
                if (Date.now() - this._localScanner.lastScan > LOCAL_RESCAN_MS)
                    this._scanLocal();
                // The pace may have slowed while nothing changed; a reading
                // older than the base interval is worth refreshing.
                if (this._mayCheckEarly() && this._sinceLastCheck() >= this._baseInterval())
                    this.refresh();
                this._render(false);
                this._playOpenAnimation();
            } else {
                this._showPage(false);
            }
        });

        this._syncActivity();
        this.refresh();
    }

    // --- Panel -----------------------------------------------------------

    _buildPanel() {
        const panelBox = box(false, {style_class: 'panel-status-menu-box headroom-panel'});
        this._panelRing = new Ring({
            style_class: 'headroom-panel-ring',
            y_align: Clutter.ActorAlign.CENTER,
        });
        followColorScheme(panelBox);

        // What Claude is doing, only there while there is something to say.
        this._panelActivity = box(false, {style_class: 'headroom-panel-activity', visible: false});
        this._panelActivityIcon = new ActivityIcon();
        this._panelActivityLabel = label('', 'headroom-panel-activity-label');
        this._panelActivity.add_child(this._panelActivityIcon);
        this._panelActivity.add_child(this._panelActivityLabel);
        this._panelActivityTime = label('', 'headroom-panel-activity-time');
        this._panelActivity.add_child(this._panelActivityTime);
        this._panelActivity.add_child(new St.Widget({style_class: 'headroom-panel-divider', y_align: Clutter.ActorAlign.CENTER}));
        panelBox.add_child(this._panelActivity);

        this._panelTag = label('', 'headroom-panel-tag');
        this._panelLabel = label('', 'headroom-panel-label');
        this._panelStatus = new St.Icon({
            icon_name: 'dialog-warning-symbolic',
            style_class: 'headroom-panel-status',
            y_align: Clutter.ActorAlign.CENTER,
            visible: false,
        });
        panelBox.add_child(this._panelStatus);
        panelBox.add_child(this._panelRing);
        panelBox.add_child(this._panelTag);
        panelBox.add_child(this._panelLabel);
        this.add_child(panelBox);
        this._panelBox = panelBox;
    }

    vfunc_event(event) {
        const type = event.type();
        if (type === Clutter.EventType.BUTTON_PRESS &&
            event.get_button() === Clutter.BUTTON_MIDDLE &&
            this._settings?.get_boolean('middle-click-refresh')) {
            this._refreshFromPanel();
            return Clutter.EVENT_STOP;
        }
        if (type === Clutter.EventType.SCROLL &&
            this._settings?.get_boolean('scroll-to-switch'))
            return this._onScroll(event);
        return super.vfunc_event(event);
    }

    _refreshFromPanel() {
        // Dim the indicator while it checks, since the menu's spinner is hidden.
        this._panelBox.opacity = 128;
        this.refresh();
    }

    _onScroll(event) {
        let steps = 0;
        switch (event.get_scroll_direction()) {
        case Clutter.ScrollDirection.UP:
            steps = -1;
            break;
        case Clutter.ScrollDirection.DOWN:
            steps = 1;
            break;
        case Clutter.ScrollDirection.SMOOTH: {
            const [, dy] = event.get_scroll_delta();
            const acc = accumulateScroll(this._scrollPending, dy);
            this._scrollPending = acc.pending;
            steps = acc.steps;
            break;
        }
        default:
            return Clutter.EVENT_PROPAGATE;
        }
        if (steps) {
            const next = cycleChoice(this._panelChoices(), this._settings.get_string('panel-limit'), steps);
            if (next)
                this._settings.set_string('panel-limit', next);
        }
        return Clutter.EVENT_STOP;
    }

    _panelChoices() {
        return panelChoices(this._result?.usage ?? null, {models: this._settings.get_boolean('show-models')});
    }

    // --- Menu ------------------------------------------------------------

    _buildMenu() {
        this.menu.box.add_style_class_name('headroom-menu');
        followColorScheme(this.menu.box);

        // The card goes straight into the menu box rather than a menu item,
        // so it is not styled as an inactive row.
        const card = box(true, {style_class: 'headroom-card', x_expand: true});
        this.menu.box.add_child(card);
        this._card = card;
        // Two pages, one shown at a time: what to know at a glance, and the rest.
        const main = box(true, {x_expand: true});
        card.add_child(main);
        this._mainPage = main;

        // Header
        const header = box(false, {style_class: 'headroom-header'});
        header.add_child(label('Headroom', 'headroom-wordmark'));
        this._planLabel = label('', 'headroom-meta');
        header.add_child(this._planLabel);
        header.add_child(new St.Widget({x_expand: true}));
        this._refreshButton = new IconButton('view-refresh-symbolic', 'Refresh');
        this._refreshButton.connect('clicked', () => this.refresh());
        header.add_child(this._refreshButton);
        const prefsButton = new IconButton('emblem-system-symbolic', 'Preferences');
        prefsButton.connect('clicked', () => this._openPreferences());
        header.add_child(prefsButton);
        main.add_child(header);

        // Shown while Claude's status page reports a problem.
        this._statusBox = box(false, {style_class: 'headroom-status', visible: false});
        this._statusBox.add_child(new St.Icon({icon_name: 'dialog-warning-symbolic', style_class: 'headroom-notice-icon', y_align: Clutter.ActorAlign.START}));
        const statusText = box(true, {x_expand: true, y_align: Clutter.ActorAlign.CENTER});
        this._statusTitle = label('', 'headroom-status-title');
        this._statusDetail = label('', 'headroom-meta', {x_expand: true});
        this._statusDetail.clutter_text.line_wrap = true;
        statusText.add_child(this._statusTitle);
        statusText.add_child(this._statusDetail);
        this._statusBox.add_child(statusText);
        const statusLink = new St.Button({
            style_class: 'headroom-link', label: 'Details ↗', accessible_name: 'Open Claude’s status page',
            can_focus: true, y_align: Clutter.ActorAlign.START,
        });
        statusLink.connect('clicked', () => this._openPage(STATUS_PAGE));
        this._statusBox.add_child(statusLink);
        main.add_child(this._statusBox);

        // Shown when the numbers below are an old reading.
        this._notice = box(false, {style_class: 'headroom-notice'});
        this._notice.add_child(new St.Icon({icon_name: 'network-offline-symbolic', style_class: 'headroom-notice-icon', y_align: Clutter.ActorAlign.CENTER}));
        this._noticeText = label('', 'headroom-notice-text');
        this._notice.add_child(this._noticeText);
        main.add_child(this._notice);

        // The primary block: the hero and its history chart belong together.
        this._primary = box(true, {style_class: 'headroom-primary'});
        main.add_child(this._primary);

        // Hero: the window that matters most right now.
        this._hero = box(false, {style_class: 'headroom-hero'});
        const ringStack = new St.Widget({layout_manager: new Clutter.BinLayout(), style_class: 'headroom-hero-ring-stack'});
        this._heroRing = new Ring({style_class: 'headroom-hero-ring'});
        ringStack.add_child(this._heroRing);
        const center = box(true, {x_align: Clutter.ActorAlign.CENTER, y_align: Clutter.ActorAlign.CENTER});
        this._heroValue = label('', 'headroom-hero-value', {x_align: Clutter.ActorAlign.CENTER});
        this._heroUnit = label('', 'headroom-hero-unit', {x_align: Clutter.ActorAlign.CENTER});
        center.add_child(this._heroValue);
        center.add_child(this._heroUnit);
        ringStack.add_child(center);
        this._hero.add_child(ringStack);

        // Which limit this is, then the one thing to know (when it resets, or when it
        // runs out at this pace), then the details in quieter text.
        const info = box(true, {style_class: 'headroom-hero-info', y_align: Clutter.ActorAlign.CENTER, x_expand: true});
        this._heroName = label('', 'headroom-hero-name');
        this._heroHeadline = label('', 'headroom-hero-headline');
        this._heroDetail = label('', 'headroom-hero-detail');
        this._pace = box(false, {style_class: 'headroom-pace'});
        this._paceDot = new St.Widget({style_class: 'headroom-pace-dot', y_align: Clutter.ActorAlign.CENTER});
        this._paceText = label('', 'headroom-pace-text');
        this._pace.add_child(this._paceDot);
        this._pace.add_child(this._paceText);
        info.add_child(this._heroName);
        info.add_child(this._heroHeadline);
        info.add_child(this._heroDetail);
        info.add_child(this._pace);
        this._hero.add_child(info);
        this._primary.add_child(this._hero);

        // History of the hero's window, with where it is heading.
        this._historyBox = box(true, {style_class: 'headroom-history'});
        this._sparkline = new Sparkline({style_class: 'headroom-sparkline', x_expand: true});
        this._historyBox.add_child(this._sparkline);
        this._historyEmpty = label('The chart fills in as Headroom checks your usage', 'headroom-empty');
        this._historyBox.add_child(this._historyEmpty);
        const historyCaption = box(false, {style_class: 'headroom-history-caption'});
        this._historyTitle = label('', 'headroom-caption');
        historyCaption.add_child(this._historyTitle);
        historyCaption.add_child(new St.Widget({x_expand: true}));
        this._historyRate = label('', 'headroom-caption');
        historyCaption.add_child(this._historyRate);
        this._historyBox.add_child(historyCaption);
        this._primary.add_child(this._historyBox);

        // The other limits: the tightest weekly one, and extra usage.
        this._limits = box(true, {style_class: 'headroom-limits', visible: false});
        this._weekRow = new LimitRow('Week');
        this._week = box(true, {style_class: 'headroom-limit-noted'});
        this._week.add_child(this._weekRow.actor);
        this._weekNote = label('', 'headroom-limit-note');
        this._week.add_child(this._weekNote);
        this._limits.add_child(this._week);
        this._extraRow = new LimitRow('Extra usage');
        this._limits.add_child(this._extraRow.actor);
        this._primary.add_child(this._limits);

        // Message state: not signed in, offline, first load.
        this._message = box(true, {style_class: 'headroom-message', x_expand: true});
        this._messageBadge = new St.Bin({style_class: 'headroom-message-badge', x_align: Clutter.ActorAlign.CENTER});
        this._messageIcon = new St.Icon({style_class: 'headroom-message-icon'});
        this._messageBadge.set_child(this._messageIcon);
        this._messageTitle = label('', 'headroom-message-title', {x_align: Clutter.ActorAlign.CENTER});
        this._messageBody = label('', 'headroom-message-body', {x_align: Clutter.ActorAlign.FILL, x_expand: true});
        this._messageBody.clutter_text.ellipsize = Pango.EllipsizeMode.NONE;
        this._messageBody.clutter_text.line_wrap = true;
        this._messageBody.clutter_text.set_line_alignment(1); // PANGO_ALIGN_CENTER
        this._messageDetail = label('', 'headroom-message-detail', {x_align: Clutter.ActorAlign.FILL, x_expand: true});
        this._messageDetail.clutter_text.line_wrap = true;
        this._messageDetail.clutter_text.set_line_alignment(1);
        this._messageButton = new St.Button({style_class: 'headroom-message-button', x_align: Clutter.ActorAlign.CENTER, can_focus: true});
        this._messageButton.connect('clicked', () => this._messageAction?.());
        this._message.add_child(this._messageBadge);
        this._message.add_child(this._messageTitle);
        this._message.add_child(this._messageBody);
        this._message.add_child(this._messageDetail);
        this._message.add_child(this._messageButton);
        main.add_child(this._message);

        this._buildActivity(main);

        this._buildActivityOffer(main);
        this._buildMore(main);

        // Footer
        main.add_child(rule());
        const footer = box(false, {style_class: 'headroom-footer'});
        this._statusDot = new St.Widget({style_class: 'headroom-status-dot', y_align: Clutter.ActorAlign.CENTER});
        this._footerText = label('', 'headroom-footer-text');
        footer.add_child(this._statusDot);
        this._footerText.x_expand = true;
        this._footerText.clutter_text.ellipsize = Pango.EllipsizeMode.END;
        footer.add_child(this._footerText);
        const link = new St.Button({style_class: 'headroom-link', label: 'Usage page ↗', accessible_name: 'Open the usage page', can_focus: true});
        link.connect('clicked', () => this._openPage(USAGE_PAGE));
        footer.add_child(link);
        main.add_child(footer);

        this._buildDetails(card);
    }

    _openPage(uri) {
        this.menu.close();
        Gio.AppInfo.launch_default_for_uri_async(uri, null, null, null);
    }

    /** Open Claude Code sessions, always listed. */
    _buildActivity(page) {
        this._activity = box(true, {visible: false});
        this._activity.add_child(rule());
        const list = box(true, {style_class: 'headroom-activity', x_expand: true});
        this._activityRows = [];
        for (let i = 0; i < ACTIVITY_ROWS; i++) {
            const row = new ActivityRow(window => {
                if (!window)
                    return;
                this.menu.close();
                Main.activateWindow(window);
            });
            this._activityRows.push(row);
            list.add_child(row.actor);
        }
        this._activityNote = label('', 'headroom-empty');
        list.add_child(this._activityNote);
        this._activity.add_child(list);
        page.add_child(this._activity);
    }

    /** One line in place of the sessions, until activity is on or it is closed. */
    _buildActivityOffer(page) {
        this._activityOffer = box(true, {visible: false});
        this._activityOffer.add_child(rule());
        const line = box(false, {style_class: 'headroom-activity-offer', x_expand: true});
        const text = box(true, {x_expand: true, y_align: Clutter.ActorAlign.CENTER});
        text.add_child(label('See what Claude is doing', 'headroom-activity-offer-title'));
        text.add_child(label('Adds hooks to Claude Code’s settings', 'headroom-meta'));
        line.add_child(text);
        const on = new St.Button({style_class: 'headroom-link', label: 'Turn on', can_focus: true});
        on.connect('clicked', () => this._settings.set_boolean('activity-enabled', true));
        line.add_child(on);
        const dismiss = new IconButton('window-close-symbolic', 'Don’t show this again');
        dismiss.connect('clicked', () => this._settings.set_boolean('activity-offer', false));
        line.add_child(dismiss);
        this._activityOffer.add_child(line);
        page.add_child(this._activityOffer);
    }

    /** The line that leads to the details page. */
    _buildMore(page) {
        this._more = box(true, {visible: false});
        this._more.add_child(rule());
        this._moreButton = new St.Button({style_class: 'headroom-more', can_focus: true, x_expand: true});
        this._moreButton.connect('clicked', () => this._showPage(true));
        const line = box(false, {style_class: 'headroom-more-line', x_expand: true});
        this._moreText = label('', 'headroom-more-text');
        this._moreMeta = label('', 'headroom-meta', {x_expand: true});
        line.add_child(this._moreText);
        line.add_child(this._moreMeta);
        line.add_child(new St.Icon({
            icon_name: 'go-next-symbolic', style_class: 'headroom-more-chevron', y_align: Clutter.ActorAlign.CENTER,
        }));
        this._moreButton.set_child(line);
        this._more.add_child(this._moreButton);
        page.add_child(this._more);
    }

    /** The second page: every weekly limit, tokens, and what sessions carry. */
    _buildDetails(card) {
        const page = box(true, {x_expand: true, visible: false});
        this._detailsPage = page;
        const header = box(false, {style_class: 'headroom-details-header'});
        this._backButton = new IconButton('go-previous-symbolic', 'Back');
        this._backButton.connect('clicked', () => this._showPage(false));
        header.add_child(this._backButton);
        header.add_child(label('Usage details', 'headroom-wordmark'));
        page.add_child(header);

        this._weekly = new DetailGroup('Weekly limits');
        this._weeklyRows = box(true, {style_class: 'headroom-rows'});
        this._weekly.body.add_child(this._weeklyRows);
        this._weekly.body.add_child(label('Marks show how much of the week has passed', 'headroom-meta'));

        this._buildLocal();

        this._context = new DetailGroup('Session context');
        this._contextRows = this._activityRows.map(() => new TextRow());
        for (const row of this._contextRows)
            this._context.body.add_child(row.actor);

        this._groups = [this._weekly, this._local, this._context];
        for (const group of this._groups)
            page.add_child(group.actor);
        card.add_child(page);
    }

    /** Claude Code usage read from the logs on this computer. */
    _buildLocal() {
        const toggle = box(false, {style_class: 'headroom-segmented', y_align: Clutter.ActorAlign.CENTER});
        this._rangeButtons = new Map();
        for (const [value, text] of LOCAL_RANGES) {
            const button = new St.Button({style_class: 'headroom-segment', label: text, can_focus: true});
            button.connect('clicked', () => this._settings.set_string('local-analytics-range', value));
            toggle.add_child(button);
            this._rangeButtons.set(value, button);
        }
        this._local = new DetailGroup('Tokens', toggle);
        // The busiest projects, then the rest as one more row.
        this._projectRows = [];
        for (let i = 0; i <= LOCAL_PROJECTS; i++) {
            const row = new ProjectRow();
            this._projectRows.push(row);
            this._local.body.add_child(row.actor);
        }
        this._modelBox = box(true, {style_class: 'headroom-models', x_expand: true});
        this._modelRows = [];
        for (let i = 0; i < LOCAL_MODELS; i++) {
            const row = new TextRow();
            this._modelRows.push(row);
            this._modelBox.add_child(row.actor);
        }
        this._local.body.add_child(this._modelBox);
        this._localEmpty = label('', 'headroom-empty');
        this._local.body.add_child(this._localEmpty);
        this._localCost = label('', 'headroom-meta');
        this._local.body.add_child(this._localCost);
    }

    /** Shows the details page, or the main one. */
    _showPage(details) {
        if (this._detailsPage.visible === details)
            return;
        const [from, to] = details ? [this._mainPage, this._detailsPage] : [this._detailsPage, this._mainPage];
        // Whoever got here by keyboard goes on from the same place.
        const focus = global.stage.get_key_focus();
        const keyboard = Boolean(focus && from.contains(focus));
        from.visible = false;
        to.visible = true;
        to.remove_all_transitions();
        to.opacity = 255;
        if (!this._card.mapped)
            return;
        to.opacity = 0;
        to.ease({opacity: 255, duration: PAGE_MS, mode: Clutter.AnimationMode.EASE_OUT_QUAD});
        if (keyboard)
            (details ? this._backButton : this._moreButton).grab_key_focus();
    }

    /** Leads to the details while there are any, and draws lines between them. */
    _syncDetails() {
        let any = false;
        for (const group of this._groups) {
            group.ruled = any;
            any ||= group.actor.visible;
        }
        this._more.visible = any;
        if (!any)
            this._showPage(false);
        const [text, meta] = this._local.actor.visible ? this._localSummary : ['Usage details', ''];
        this._moreText.text = text;
        this._moreMeta.text = meta;
        this._moreButton.accessible_name = [text, meta, meta ? 'Usage details' : ''].filter(Boolean).join(', ');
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
            this._weeklyRows.add_child(row.actor);
        }
        return row;
    }

    // --- Data ------------------------------------------------------------

    _baseInterval() {
        return this._settings.get_uint('refresh-interval');
    }

    _sinceLastCheck() {
        return this._lastCheckAt ? (GLib.get_monotonic_time() - this._lastCheckAt) / 1e6 : Infinity;
    }

    /** Whether checking before the planned time is fine (not while rate limited). */
    _mayCheckEarly() {
        return !this._busy && this._error?.status !== 429;
    }

    _scheduleIn(seconds) {
        if (this._timeoutId)
            GLib.source_remove(this._timeoutId);
        this._timeoutId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, Math.max(1, Math.round(seconds)), () => {
            this._timeoutId = 0;
            this.refresh();
            return GLib.SOURCE_REMOVE;
        });
    }

    async _scanLocal() {
        if (!this._settings?.get_boolean('local-analytics'))
            return;
        try {
            this._localLedger = await this._localScanner.scan(rangeStart('week'));
        } catch (e) {
            if (e?.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED))
                return;
            console.error(`Headroom: reading Claude Code logs failed: ${e}`);
        }
        this._renderLocal();
    }

    /**
     * Brings Claude Code's hooks in line with the settings. The hooks stay in
     * place while the extension is off, since locking the screen does that.
     * One change finishes before the next starts, so quick clicks can't leave
     * hooks behind.
     */
    _syncActivity() {
        this._activitySync = (this._activitySync ?? Promise.resolve()).then(() => this._syncActivityNow());
    }

    async _syncActivityNow() {
        const store = this._activityStore;
        const settings = this._settings;
        if (!store)
            return;
        const enabled = settings.get_boolean('activity-enabled');
        const folder = claudeFolder(settings.get_string('claude-config-dir'));
        const installed = settings.get_string('activity-folder');
        try {
            if (installed && (!enabled || installed !== folder)) {
                await store.uninstall(installed);
                settings.set_string('activity-folder', '');
            }
            if (enabled) {
                // Every time, for a new version of the script or Claude Code.
                await store.install(folder);
                settings.set_string('activity-folder', folder);
            }
        } catch (e) {
            if (e?.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED))
                return;
            console.warn(`Headroom: changing Claude Code's hooks failed: ${e.message}`);
            // Already working hooks are not worth giving up over one failure.
            if (enabled && !settings.get_string('activity-folder')) {
                Main.notify('Headroom couldn’t show Claude activity', e.message);
                settings.set_boolean('activity-enabled', false);
            }
        }
        if (this._activityStore !== store)
            return;
        if (settings.get_boolean('activity-enabled')) {
            store.watch(() => this._loadActivity());
            this._loadActivity();
        } else {
            store.unwatch();
            this._sessions = [];
            this._renderActivity();
        }
    }

    async _loadActivity() {
        try {
            const sessions = await this._activityStore.load();
            if (!this._settings)
                return;
            // A request that failed may be the first sign of an outage.
            const failed = s => s.event === 'StopFailure' && s.detail !== 'rate_limit';
            if (sessions.some(s => failed(s) && !this._sessions.some(o => o.id === s.id && o.at === s.at)))
                this._checkStatus(STATUS_SOON_SECONDS);
            this._sessions = this._settings.get_boolean('activity-enabled') ? sessions : [];
            this._renderActivity();
        } catch (e) {
            if (!e?.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED))
                console.error(`Headroom: reading Claude activity failed: ${e}`);
        }
    }

    /**
     * Reads Claude's status page, unless that was done recently.
     *
     * @param {number} [minSeconds] how recently
     */
    async _checkStatus(minSeconds = STATUS_SECONDS) {
        if (!this._settings?.get_boolean('status-check'))
            return;
        const now = GLib.get_monotonic_time() / 1e6;
        if (this._statusTriedAt && now - this._statusTriedAt < minSeconds)
            return;
        this._statusTriedAt = now;
        try {
            const status = await this._client.fetchStatus(this._statusCancellable);
            if (!this._settings?.get_boolean('status-check'))
                return;
            this._status = status;
            this._statusAt = now;
        } catch (e) {
            if (!this._settings || e?.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED))
                return;
            // Not being able to ask says nothing about Claude Code.
            if (now - this._statusAt > STATUS_STALE_SECONDS)
                this._status = null;
        }
        this._renderStatus();
    }

    /** Picks the wait before the next check from the last outcome. */
    _plan() {
        const base = this._baseInterval();
        if (this._error) {
            return {
                seconds: errorInterval({
                    base,
                    failures: this._poll.failures,
                    auth: Boolean(this._error.auth),
                    rateLimited: this._error.status === 429,
                    retryAfter: this._error.retryAfter ?? null,
                }),
                reason: 'error',
            };
        }
        return nextInterval({
            base,
            adaptive: this._settings.get_boolean('adaptive-refresh'),
            state: this._poll,
            usage: this._result?.usage ?? null,
            thresholds: this._settings.get_value('notify-thresholds').deepUnpack(),
            idleSeconds: this._idleMonitor.get_idletime() / 1000,
        });
    }

    /**
     * Schedules the next check, counting the time since the last one, and
     * watches for the user coming back if the pace slowed for them being away.
     */
    _replan() {
        if (!this._settings || this._busy)
            return;
        const pace = this._plan();
        this._scheduleIn(Math.max(RETURN_DELAY_SECONDS, pace.seconds - this._sinceLastCheck()));
        if (pace.reason === 'away' && !this._activeWatchId) {
            // User-active watches fire once and remove themselves.
            this._activeWatchId = this._idleMonitor.add_user_active_watch(() => {
                this._activeWatchId = 0;
                this._replan();
            });
        }
    }

    async refresh() {
        this._scanLocal();
        this._checkStatus();
        this._cancellable?.cancel();
        const cancellable = new Gio.Cancellable();
        this._cancellable = cancellable;
        this._setBusy(true);

        try {
            const result = await this._client.fetch(cancellable);
            await this._historyLoaded;
            if (cancellable.is_cancelled())
                return;
            this._result = result;
            this._error = null;
            this._updatedAt = new Date();
            this._poll = observe(this._poll, result.usage);
            const resets = this._recordHistory(result.usage);
            this._maybeNotify(result.usage, resets);
        } catch (e) {
            if (cancellable.is_cancelled() || e?.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED))
                return;
            this._error = e;
            this._poll = observeFailure(this._poll);
            if (e?.name !== 'UsageError')
                console.error(`Headroom: refresh failed: ${e}`);
        } finally {
            if (this._cancellable === cancellable) {
                this._cancellable = null;
                this._lastCheckAt = GLib.get_monotonic_time();
                this._setBusy(false);
                this._replan();
            }
        }
        this._render(true);
    }

    _setBusy(busy) {
        this._busy = busy;
        this._refreshButton?.setBusy(busy);
        if (!busy && this._panelBox)
            this._panelBox.opacity = 255;
    }

    /**
     * Logs the session and weekly readings and saves the log.
     *
     * @returns {Map<string, object>} windows that reset since the last reading
     */
    _recordHistory(usage) {
        const resets = new Map();
        const monthly = monthlyWindow(usage);
        const windows = [
            ['session', usage.session, SESSION_HOURS],
            ['weekly', usage.weekly, WEEK_HOURS],
            ['monthly', monthly, monthly ? monthHours(monthly.resetsAt) : 31 * 24],
        ];
        for (const [key, window, hours] of windows) {
            if (!window)
                continue;
            const {history, reset} = recordSample(this._history, key, window, hours);
            this._history = history;
            if (reset)
                resets.set(key, reset);
        }
        this._historyStore.save(this._history);
        return resets;
    }

    _maybeNotify(usage, resets = new Map()) {
        if (!this._settings.get_boolean('notifications-enabled'))
            return;
        const thresholds = this._settings.get_value('notify-thresholds').deepUnpack();
        this._maybeNotifyReset(usage, resets, thresholds);
        const windows = [
            ['session', 'session', usage.session],
            ['weekly', 'weekly limit', usage.weekly],
            ['monthly', 'monthly limit', monthlyWindow(usage)],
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

    _maybeNotifyReset(usage, resets, thresholds) {
        if (!this._settings.get_boolean('notify-reset'))
            return;
        // "High" means past the lowest alert threshold.
        const valid = thresholds.filter(t => Number.isFinite(t) && t > 0);
        const minPeak = valid.length ? Math.min(...valid) : 75;
        const windows = [
            ['session', SESSION_HOURS, usage.session,
                'Your Claude session is fresh again', 'session'],
            ['weekly', WEEK_HOURS, usage.weekly,
                'Your weekly Claude limit has reset', 'weekly limit'],
            ['monthly', 31 * 24, monthlyWindow(usage),
                'Your monthly Claude limit has reset', 'monthly limit'],
        ];
        for (const [key, hours, window, title, name] of windows) {
            const reset = resets.get(key);
            if (!window || !shouldNotifyReset(reset, minPeak, hours))
                continue;
            Main.notify(title,
                `You'd used ${Math.round(reset.peak)}% of your ${name}. You're back to ${Math.round(window.percent)}%.`);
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
        // A weekday is enough within the week; further out, name the date.
        if (hoursAway > 6 * 24)
            return `${dt.format('%a %b %-d')} ${time}`;
        return hoursAway > 20 ? `${dt.format('%a')} ${time}` : time;
    }

    /** When something began: a time today, or a weekday or date with it. */
    _formatSince(date) {
        const dt = GLib.DateTime.new_from_unix_local(Math.floor(date.getTime() / 1000));
        const h24 = this._interface.get_string('clock-format') === '24h';
        const time = dt.format(h24 ? '%H:%M' : '%-l:%M %p');
        const midnight = new Date().setHours(0, 0, 0, 0);
        if (date.getTime() >= midnight)
            return time;
        return `${dt.format(midnight - date.getTime() < 6 * 86400e3 ? '%a' : '%b %-d')} ${time}`;
    }

    /** The day of a reset, such as "Tue", or its time when that is soon. */
    _formatResetDay(date) {
        if (date.getTime() - Date.now() <= 20 * 3600e3)
            return this._formatClock(date);
        return GLib.DateTime.new_from_unix_local(Math.floor(date.getTime() / 1000)).format('%a');
    }

    /** A reset date such as "Jan 1", with the time unless it is local midnight or `time` is false. */
    _formatResetDate(date, time = true) {
        const dt = GLib.DateTime.new_from_unix_local(Math.floor(date.getTime() / 1000));
        const day = dt.format('%b %-d');
        if (!time || (dt.get_hour() === 0 && dt.get_minute() === 0))
            return day;
        const h24 = this._interface.get_string('clock-format') === '24h';
        return `${day}, ${dt.format(h24 ? '%H:%M' : '%-l:%M %p')}`;
    }

    _render(animate) {
        if (!this._settings)
            return;
        const showRemaining = this._settings.get_boolean('show-remaining');
        const colors = this._settings.get_boolean('color-indicator');
        const mode = this._settings.get_string('panel-mode');
        const usage = this._result?.usage ?? null;
        const primary = primaryWindow(usage);
        const hours = primary?.hours ?? WEEK_HOURS;
        const shown = p => (showRemaining ? Math.max(0, 100 - p) : p);

        // Panel: the limit picked by scrolling or in the preferences.
        const panel = resolvePanelChoice(this._panelChoices(), this._settings.get_string('panel-limit'));
        this._panelRing.visible = mode !== 'percent';
        this._panelLabel.visible = mode !== 'icon';
        this._panelTag.text = panel?.tag ?? '';
        this._panelTag.visible = Boolean(panel?.tag);
        if (panel) {
            this._panelLabel.text = `${Math.round(shown(panel.percent))}%`;
            this._panelRing.setValue(panel.percent / 100, animate);
            const sev = colors && panel.percent >= 75 ? panel.percent : null;
            const week = panel.key === 'session' && this._settings.get_boolean('panel-week-ring') ? usage.weekly : null;
            this._setPanelWeek(week, colors);
            setSeverity(this._panelRing, sev);
            setSeverity(this._panelLabel, sev);
        } else {
            this._panelLabel.text = this._error ? '!' : '';
            this._panelRing.setValue(0, false);
            this._setPanelWeek(null, colors);
            setSeverity(this._panelRing, null);
            setSeverity(this._panelLabel, null);
        }

        // Header
        const plan = this._result?.plan;
        this._planLabel.visible = Boolean(plan);
        this._planLabel.text = plan ? capitalize(plan) : '';

        // Hero or message
        const message = this._messageFor(primary);
        this._message.visible = Boolean(message);
        this._primary.visible = !message;
        if (message)
            this._weekly.actor.visible = false;
        if (message) {
            this._messageIcon.icon_name = message.icon;
            this._messageBadge.style_class = `headroom-message-badge headroom-tone-${message.tone ?? 'accent'}`;
            this._messageTitle.text = message.title;
            this._messageBody.text = message.body ?? '';
            this._messageBody.visible = Boolean(message.body);
            this._messageDetail.text = message.detail ?? '';
            this._messageDetail.visible = Boolean(message.detail);
            this._messageButton.visible = Boolean(message.action);
            this._messageButton.label = message.action ?? '';
            this._messageAction = message.onAction;
        } else {
            const samples = samplesFor(this._history, primary.key, hours);
            const rate = windowRate(samples, primary.key);
            this._renderHero(primary, hours, rate, {showRemaining, colors, animate});
            this._renderHistory(primary, hours, samples, rate, colors);
            this._renderLimits(usage, primary, {showRemaining, colors});
        }

        // An old reading stays on screen, flagged, rather than disappearing.
        const stale = Boolean(this._error) && Boolean(usage);
        this._notice.visible = stale;
        if (stale) {
            this._noticeText.text = this._error.auth
                ? 'Signed out. Showing your last reading'
                : 'Offline. Showing your last reading';
        }
        this._primary.opacity = stale ? 160 : 255;

        // Footer
        this._statusDot.visible = Boolean(this._error);
        const parts = [];
        if (stale && this._updatedAt)
            parts.push(`Last updated ${formatAgo(this._updatedAt)}`);
        else if (this._updatedAt)
            parts.push(`Updated ${formatAgo(this._updatedAt)}`);
        else if (this._error?.auth)
            parts.push('Not signed in');
        else
            parts.push(this._busy ? 'Checking…' : 'Not updated yet');
        if (this._result?.source)
            parts.push(this._result.source);
        this._footerText.text = parts.join(' · ');

        this._renderLocal();
    }

    /** Draws the week inside the top bar's ring, or takes it out for null. */
    _setPanelWeek(week, colors) {
        const ring = this._panelRing;
        ring.inner = week ? week.percent / 100 : -1;
        if (week)
            ring.add_style_class_name('headroom-panel-ring-two');
        else
            ring.remove_style_class_name('headroom-panel-ring-two');
        setSeverity(ring, week && colors && week.percent >= 75 ? week.percent : null, 'headroom-inner-');
    }

    _renderStatus() {
        if (!this._settings)
            return;
        const status = this._status;
        this._panelStatus.visible = Boolean(status);
        this._statusBox.visible = Boolean(status);
        if (!status)
            return;
        this._statusTitle.text = status.title;
        this._statusDetail.text = [status.detail, status.since ? `since ${this._formatSince(status.since)}` : '']
            .filter(Boolean).join(' · ');
        this._statusDetail.visible = Boolean(this._statusDetail.text);
    }

    /** Open windows, for finding the one a session runs in. */
    _windows() {
        return global.get_window_actors().map(a => a.meta_window)
            .filter(w => w?.get_window_type() === Meta.WindowType.NORMAL && !w.is_skip_taskbar())
            .map(window => ({window, pid: window.get_pid(), title: window.get_title() ?? ''}));
    }

    _renderActivity() {
        if (!this._settings)
            return;
        const now = Date.now() / 1000;
        const enabled = this._settings.get_boolean('activity-enabled');
        const motion = this._settings.get_string('activity-motion');
        const rows = activityRows(this._sessions, now);

        const top = panelActivity(rows, now, activitySeenAt);
        this._panelActivity.visible = Boolean(top);
        if (top) {
            const labels = this._settings.get_boolean('activity-labels');
            this._panelActivityIcon.set(top.kind, motion);
            this._panelActivityLabel.visible = labels;
            this._panelActivityLabel.text = top.label;
            this._panelActivityTime.visible = labels && top.kind === 'working' && Boolean(top.time);
            this._panelActivityTime.text = top.time;
            this._panelActivity.style_class = `headroom-panel-activity headroom-activity-${top.kind}`;
        }

        this._activity.visible = enabled;
        this._activityOffer.visible = !enabled && this._settings.get_boolean('activity-offer');
        if (enabled) {
            const windows = this.menu.isOpen ? this._windows() : [];
            this._activityRows.forEach((row, i) => {
                row.actor.visible = i < rows.length;
                this._contextRows[i].actor.visible = false;
                if (!rows[i])
                    return;
                const session = this._sessions.find(s => s.id === rows[i].id);
                const window = sessionWindow(this._activityStore.processes(session), folderName(session.cwd), windows)?.window ?? null;
                const note = contextNote(session.context, rows[i].kind, now);
                row.update(rows[i], motion, note, window);
                this._contextRows[i].actor.visible = Boolean(note.text);
                this._contextRows[i].update(rows[i].name, [note.text, note.cache].filter(Boolean).join(' · '));
            });
            const more = rows.length - ACTIVITY_ROWS;
            this._activityNote.visible = !rows.length || more > 0;
            this._activityNote.text = rows.length ? `and ${more} more` : 'No open sessions';
        }
        this._context.actor.visible = enabled && this._contextRows.some((r, i) => i < rows.length && r.actor.visible);
        this._syncDetails();

        // Timers only need to move while one is on show.
        if (this._activityTickId)
            GLib.source_remove(this._activityTickId);
        this._activityTickId = 0;
        if (rows.length) {
            const seconds = top || this.menu.isOpen ? ACTIVITY_TICK_SECONDS : ACTIVITY_CHECK_SECONDS;
            this._activityTickId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, seconds, () => {
                this._activityTickId = 0;
                this._sessions = this._sessions.filter(s => this._activityStore.isRunning(s));
                this._renderActivity();
                return GLib.SOURCE_REMOVE;
            });
        }
    }

    _renderLocal() {
        if (!this._settings)
            return;
        const ledger = this._localLedger;
        // Without any Claude Code use this week, there is nothing to show.
        const enabled = this._settings.get_boolean('local-analytics');
        if (!enabled || !ledger || ledger.size === 0) {
            this._local.actor.visible = false;
            this._syncDetails();
            return;
        }
        this._local.actor.visible = true;

        const range = this._settings.get_string('local-analytics-range');
        for (const [value, button] of this._rangeButtons)
            button.style_class = `headroom-segment headroom-segment-${value === range ? 'active' : 'idle'}`;

        const s = ledger.summarize(rangeStart(range));
        const empty = s.requests === 0;
        this._localEmpty.visible = empty;
        this._localEmpty.text = range === 'today' ? 'No Claude Code use yet today' : 'No Claude Code use this week';
        const tokens = formatTokens(s.tokens);
        this._localSummary = range === 'today'
            ? [empty ? 'No tokens yet' : `${tokens} tokens`, 'today']
            : [empty ? 'No tokens' : `${tokens} tokens`, 'in 7 days'];

        const shown = s.projects.slice(0, LOCAL_PROJECTS);
        const rest = s.projects.slice(LOCAL_PROJECTS);
        if (rest.length)
            shown.push({label: `${rest.length} more`, tokens: rest.reduce((n, p) => n + p.tokens, 0)});
        const top = Math.max(0, ...shown.map(p => p.tokens));
        this._projectRows.forEach((row, i) => {
            const p = shown[i];
            row.actor.visible = Boolean(p);
            if (p)
                row.update({name: p.label, fraction: top ? p.tokens / top : 0, text: formatTokens(p.tokens)});
        });

        this._modelBox.visible = !empty;
        this._modelRows.forEach((row, i) => {
            const m = s.models[i];
            row.actor.visible = Boolean(m);
            if (m)
                row.update(m.label, formatTokens(m.tokens));
        });
        this._localCost.visible = s.cost > 0;
        this._localCost.text = `Worth ${s.unpriced ? 'at least' : 'about'} ${formatCost(s.cost)} at API prices`;
        this._syncDetails();
    }

    _messageFor(primary) {
        if (primary)
            return null;
        if (this._error?.auth) {
            return {
                icon: 'dialog-password-symbolic',
                tone: 'accent',
                title: 'Sign in to see your usage',
                body: this._error.message,
                action: 'Open preferences',
                onAction: () => this._openPreferences(),
            };
        }
        if (this._error) {
            const limited = this._error.status === 429;
            return {
                icon: limited ? 'preferences-system-time-symbolic' : 'network-offline-symbolic',
                tone: 'warn',
                title: limited ? 'Claude asked Headroom to slow down' : 'Can’t reach Claude right now',
                body: limited
                    ? 'Headroom will check again when Claude allows it.'
                    : 'Headroom keeps trying in the background.',
                detail: limited ? '' : this._error.message,
                action: limited ? null : 'Try again',
                onAction: () => this.refresh(),
            };
        }
        if (this._result) {
            return {
                icon: 'face-smile-big-symbolic',
                tone: 'neutral',
                title: 'No limits to show',
                body: 'Your plan didn’t report any usage windows.',
            };
        }
        return {
            icon: 'content-loading-symbolic',
            tone: 'neutral',
            title: 'Checking your usage…',
        };
    }

    _renderHero(primary, hours, rate, {showRemaining, colors, animate}) {
        const left = Math.max(0, 100 - primary.percent);
        this._heroValue.text = `${Math.round(showRemaining ? left : primary.percent)}%`;
        this._heroUnit.text = showRemaining ? 'left' : 'used';
        this._heroRing.setValue(primary.percent / 100, animate);
        this._heroRing.marker = elapsedFraction(primary.resetsAt, hours) ?? -1;
        setSeverity(this._heroRing, colors ? primary.percent : 0);

        this._heroName.text = {session: '5-hour limit', weekly: 'Weekly limit', monthly: 'Monthly limit'}[primary.key];
        const countdown = formatCountdown(primary.resetsAt);
        const resetIn = countdown === 'now' ? 'Resets now' : countdown ? `Resets in ${countdown}` : '';
        const resetAt = primary.resetsAt ? this._formatClock(primary.resetsAt) : '';

        const reset = [resetIn, resetAt].filter(Boolean).join(primary.key === 'session' ? ', at ' : ', ');

        // The headline is whichever comes first: running out, or the reset.
        // Running out is said in the severity color; everything else is quiet.
        const f = forecast(primary, hours, new Date(), rate);
        const state = f?.state ?? null;
        const runsOut = state === 'hot' && f.hitsLimitAt ? formatCountdown(f.hitsLimitAt) : '';
        let headline = resetIn || 'No reset time';
        let detail = resetAt ? `at ${resetAt}` : '';
        let pace = {cool: 'Plenty of headroom', steady: 'On pace to last'}[state] ?? '';
        if (state === 'limited') {
            headline = 'Limit reached';
            detail = reset;
            pace = '';
        } else if (runsOut) {
            headline = `Runs out in ~${runsOut}`;
            detail = f.basis === 'recent' ? 'at your current pace' : 'at this pace';
            pace = reset;
        }
        // A monthly limit is money: lead with what's left, and name the reset
        // by its date, since a countdown in days says little.
        if (primary.key === 'monthly') {
            const {used, limit, currency} = this._result.usage.extra;
            const left = formatMoneyCompact(Math.max(0, limit - used), currency);
            // Without the time, which doesn't always fit here. The details have it.
            const resets = this._formatResetDate(primary.resetsAt, false);
            if (state === 'limited') {
                detail = `Resets ${this._formatResetDate(primary.resetsAt)}`;
            } else if (runsOut) {
                pace = `${left} left, resets ${resets}`;
            } else {
                headline = `${left} left`;
                detail = `of ${formatMoneyCompact(limit, currency)}, resets ${resets}`;
                const budget = dailyBudget(this._result.usage.extra, primary.resetsAt);
                if (budget !== null)
                    pace = `${formatMoney(budget, currency)} a day until then`;
            }
        }
        this._heroHeadline.text = headline;
        this._heroHeadline.style_class = 'headroom-hero-headline';
        if (colors && (state === 'limited' || runsOut))
            this._heroHeadline.add_style_class_name(`headroom-${state === 'limited' ? 'critical' : severity(Math.max(75, primary.percent))}`);
        this._heroDetail.text = detail;
        this._heroDetail.visible = Boolean(detail);
        this._paceText.text = pace;
        this._pace.visible = Boolean(pace);
        // A dot for the forecast; the reset line under a warning needs none.
        const forecastLine = state === 'cool' || state === 'steady';
        this._paceDot.visible = forecastLine;
        this._paceText.style_class = forecastLine ? 'headroom-pace-text' : 'headroom-hero-detail';
    }

    _renderHistory(primary, hours, samples, rate, colors) {
        const session = primary.key === 'session';
        const start = primary.resetsAt ? new Date(primary.resetsAt.getTime() - hours * 3600e3) : null;
        this._historyTitle.text = {session: start ? `Since ${this._formatSince(start)}` : 'Last 5 hours', weekly: 'This week', monthly: 'This month'}[primary.key];
        const monthly = primary.key === 'monthly';
        const extra = this._result.usage.extra;
        this._historyRate.text = monthly
            ? formatSpendRate(rate, extra.limit, extra.currency)
            : formatRate(rate, session ? 'hour' : 'day');

        // A slow adaptive pace is not a gap in the readings.
        const base = this._baseInterval();
        const slowest = this._settings.get_boolean('adaptive-refresh') ? slowestInterval(base) : base;
        // Over a month, a night with the computer asleep is not worth showing.
        const gapMs = Math.max(GAP_INTERVALS * base, 1.5 * slowest, monthly ? 24 * 3600 : 0) * 1000;
        const now = new Date();
        const segments = sparklineSegments(samples, primary.resetsAt, hours, gapMs, now);
        const points = segments.reduce((n, seg) => n + seg.length, 0);
        this._sparkline.visible = points >= 2;
        this._historyEmpty.visible = points < 2;
        this._historyRate.visible = points >= 2;
        this._historyTitle.get_parent().visible = points >= 2;
        if (points < 2)
            return;

        // Without a reset time the chart ends now, so there is nothing ahead.
        const nowX = primary.resetsAt ? elapsedFraction(primary.resetsAt, hours, now) : 1;
        let projection = null;
        if (rate !== null && rate > 0 && primary.resetsAt && primary.percent < 100) {
            const remainingH = (primary.resetsAt.getTime() - now.getTime()) / 3600e3;
            const hoursToLimit = (100 - primary.percent) / rate;
            const h = Math.min(remainingH, hoursToLimit);
            projection = [Math.min(1, nowX + h / hours), Math.min(1, (primary.percent + rate * h) / 100)];
        }
        // Say so when the readings start late, or the empty part looks like no use.
        const [firstX] = segments.find(seg => seg.length)[0];
        if (start && firstX > LATE_START)
            this._historyTitle.text = `Tracking since ${this._formatSince(new Date(start.getTime() + firstX * hours * 3600e3))}`;
        this._sparkline.setData(segments, primary.resetsAt ? nowX : -1, projection);
        setSeverity(this._sparkline, colors ? primary.percent : 0);
    }

    /** The limits besides the hero's: the tightest on the main page, all of them in the details. */
    _renderLimits(usage, primary, {showRemaining, colors}) {
        const limits = [];
        // Skip the total when the hero already shows it.
        if (usage.weekly && primary.key !== 'weekly')
            limits.push({key: 'all', name: 'All models', ...usage.weekly});
        if (this._settings.get_boolean('show-models'))
            limits.push(...usage.models.map(m => ({key: m.key, name: m.label, percent: m.percent, resetsAt: m.resetsAt})));
        const fields = limit => ({
            percent: limit.percent,
            elapsed: elapsedFraction(limit.resetsAt, WEEK_HOURS),
            text: showRemaining ? `${Math.round(Math.max(0, 100 - limit.percent))}% left` : `${Math.round(limit.percent)}%`,
            colors,
        });

        const tightest = tightestWeekly(limits);
        this._week.visible = Boolean(tightest);
        this._weekNote.visible = Boolean(tightest?.runsOutAt);
        if (tightest) {
            this._weekRow.update({name: tightest.key === 'all' ? 'Week' : `Week, ${tightest.name}`, ...fields(tightest)});
            if (tightest.runsOutAt)
                this._weekNote.text = this._shortfallText(tightest);
            this._weekNote.style_class = `headroom-limit-note${colors ? ' headroom-warning' : ''}`;
        }

        this._weekly.actor.visible = limits.length > 0;
        const resetsAt = limits.find(l => l.resetsAt)?.resetsAt;
        this._weekly.meta = resetsAt ? `Resets ${this._formatClock(resetsAt)}` : '';
        for (const limit of limits)
            this._limitRow(limit.key, limit.name).update({name: limit.name, ...fields(limit)});
        for (const [key, row] of this._limitRows)
            row.actor.visible = limits.some(l => l.key === key);

        // On a monthly-only plan the spend is the limit itself, not extra.
        const extra = primary.key === 'monthly' ? null : usage.extra;
        this._extraRow.actor.visible = Boolean(extra);
        if (extra) {
            const {used, limit, currency} = extra;
            let text = `${formatMoneyCompact(used, currency)} this month`;
            if (limit && showRemaining)
                text = `${formatMoneyCompact(Math.max(0, limit - used), currency)} left`;
            else if (limit)
                text = `${formatMoneyCompact(used, currency)} of ${formatMoneyCompact(limit, currency)}`;
            this._extraRow.update({percent: limit ? (used / limit) * 100 : 0, elapsed: null, text, colors});
            this._extraRow.meter.visible = Boolean(limit);
        }
        this._limits.visible = Boolean(tightest || extra);
    }

    /** When a weekly limit runs out, against when it resets. */
    _shortfallText({percent, runsOutAt, resetsAt}) {
        let out = this._formatResetDay(runsOutAt);
        let resets = this._formatResetDay(resetsAt);
        // The same day takes the time to tell them apart.
        if (out === resets) {
            out = this._formatClock(runsOutAt);
            resets = this._formatClock(resetsAt);
        }
        const what = percent >= 100 ? 'Limit reached' : `Runs out ${out}`;
        return resetsAt ? `${what}, resets ${resets}` : what;
    }

    _playOpenAnimation() {
        if (!this._primary.visible)
            return;
        // Start from empty, then fill once the menu is mapped (easing an
        // unmapped actor jumps straight to the end).
        const target = this._heroRing.value;
        this._heroRing.setValue(0, false);
        const meters = [this._weekRow, this._extraRow].map(row => row.meter);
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
        this._statusCancellable.cancel();
        if (this._timeoutId) {
            GLib.source_remove(this._timeoutId);
            this._timeoutId = 0;
        }
        if (this._settingsChangedId) {
            this._settings.disconnect(this._settingsChangedId);
            this._settingsChangedId = 0;
        }
        if (this._networkId) {
            this._networkMonitor.disconnect(this._networkId);
            this._networkId = 0;
        }
        if (this._sleepId) {
            Gio.DBus.system.signal_unsubscribe(this._sleepId);
            this._sleepId = 0;
        }
        if (this._activeWatchId) {
            this._idleMonitor.remove_watch(this._activeWatchId);
            this._activeWatchId = 0;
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
        this._historyStore?.destroy();
        this._historyStore = null;
        this._localScanner?.destroy();
        this._localScanner = null;
        this._localLedger = null;
        this._activityStore?.destroy();
        this._activityStore = null;
        if (this._activityTickId)
            GLib.source_remove(this._activityTickId);
        this._activityTickId = 0;
        this._settings = null;
        this._interface = null;
        super.destroy();
    }
});

export default class HeadroomExtension extends Extension {
    enable() {
        this._indicator = new HeadroomIndicator(this);
        Main.panel.addToStatusArea(this.uuid, this._indicator);

        // Empty by default; set in the preferences. Mutter follows changes
        // to the key on its own.
        this._settings = this.getSettings();
        Main.wm.addKeybinding(MENU_SHORTCUT_KEY, this._settings,
            Meta.KeyBindingFlags.IGNORE_AUTOREPEAT,
            Shell.ActionMode.NORMAL | Shell.ActionMode.OVERVIEW,
            () => this._indicator?.menu.toggle());
    }

    disable() {
        Main.wm.removeKeybinding(MENU_SHORTCUT_KEY);
        this._settings = null;
        this._indicator?.destroy();
        this._indicator = null;
    }
}
