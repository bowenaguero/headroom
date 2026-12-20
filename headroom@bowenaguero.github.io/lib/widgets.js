// SPDX-License-Identifier: MIT
//
// Small custom widgets for the indicator and its menu: a ring gauge drawn
// with Cairo, a slim meter, a usage sparkline, and a round icon button.
// Colors come from the stylesheet so they follow the shell theme.

import Clutter from 'gi://Clutter';
import GObject from 'gi://GObject';
import St from 'gi://St';

export const EASE_MS = 520;
const EASE_MODE = Clutter.AnimationMode.EASE_OUT_CUBIC;

function lookupColor(node, name) {
    const [found, color] = node.lookup_color(name, false);
    return found ? color : null;
}

function lookupLength(node, name, fallback) {
    const [found, length] = node.lookup_length(name, false);
    return found ? length : fallback;
}

function setSource(cr, color, alphaScale = 1) {
    cr.setSourceRGBA(color.red / 255, color.green / 255, color.blue / 255,
        (color.alpha / 255) * alphaScale);
}

/**
 * A circular gauge. `value` is the filled fraction (0 to 1) and `marker`, when
 * 0 or more, draws a small tick showing how much of the window has elapsed.
 *
 * Style properties (all optional):
 *   -headroom-ring-width   stroke width
 *   -headroom-fill-color   fill; defaults to the foreground color
 *   -headroom-track-color  track; defaults to the foreground at 22%
 *   -headroom-marker-color elapsed-time tick
 */
export const Ring = GObject.registerClass({
    GTypeName: 'HeadroomRing',
    Properties: {
        'value': GObject.ParamSpec.double('value', null, null,
            GObject.ParamFlags.READWRITE, 0, 1, 0),
        'marker': GObject.ParamSpec.double('marker', null, null,
            GObject.ParamFlags.READWRITE, -1, 1, -1),
    },
}, class Ring extends St.DrawingArea {
    get value() {
        return this._value ?? 0;
    }

    set value(v) {
        v = Math.min(1, Math.max(0, v));
        if (v === this._value)
            return;
        this._value = v;
        this.notify('value');
        this.queue_repaint();
    }

    get marker() {
        return this._marker ?? -1;
    }

    set marker(v) {
        if (v === this._marker)
            return;
        this._marker = v;
        this.notify('marker');
        this.queue_repaint();
    }

    /**
     * Moves to `value`, animated unless `animate` is false.
     *
     * @param {number} value target fraction
     * @param {boolean} [animate] whether to ease
     */
    setValue(value, animate = true) {
        const target = Math.min(1, Math.max(0, value));
        this.remove_transition('value');
        if (!animate || !this.mapped) {
            this.value = target;
            return;
        }
        this.ease_property('value', target, {duration: EASE_MS, mode: EASE_MODE});
    }

    vfunc_style_changed() {
        super.vfunc_style_changed();
        this.queue_repaint();
    }

    vfunc_repaint() {
        const cr = this.get_context();
        const [w, h] = this.get_surface_size();
        const node = this.get_theme_node();
        const fg = node.get_foreground_color();

        const width = lookupLength(node, '-headroom-ring-width', Math.max(2, w / 8));
        const radius = (Math.min(w, h) - width) / 2;
        const cx = w / 2;
        const cy = h / 2;
        const start = -Math.PI / 2;

        cr.setLineCap(1); // CAIRO_LINE_CAP_ROUND
        cr.setLineWidth(width);

        // Track
        const track = lookupColor(node, '-headroom-track-color');
        if (track)
            setSource(cr, track);
        else
            setSource(cr, fg, 0.22);
        cr.arc(cx, cy, radius, 0, 2 * Math.PI);
        cr.stroke();

        // Fill
        if (this.value > 0.001) {
            setSource(cr, lookupColor(node, '-headroom-fill-color') ?? fg);
            cr.arc(cx, cy, radius, start, start + this.value * 2 * Math.PI);
            cr.stroke();
        }

        // Elapsed-time tick, sitting just outside the stroke.
        if (this.marker >= 0) {
            const marker = lookupColor(node, '-headroom-marker-color');
            if (marker) {
                const a = start + this.marker * 2 * Math.PI;
                const inner = radius - width / 2 - 1;
                const outer = radius + width / 2 + 1;
                cr.setLineWidth(Math.max(1.5, width / 4));
                setSource(cr, marker);
                cr.moveTo(cx + inner * Math.cos(a), cy + inner * Math.sin(a));
                cr.lineTo(cx + outer * Math.cos(a), cy + outer * Math.sin(a));
                cr.stroke();
            }
        }

        cr.$dispose();
    }
});

/**
 * A slim horizontal meter with an optional elapsed-time tick.
 */
export const Meter = GObject.registerClass({
    GTypeName: 'HeadroomMeter',
}, class Meter extends St.Widget {
    _init(width, height = 6) {
        super._init({
            style_class: 'headroom-meter',
            layout_manager: new Clutter.FixedLayout(),
            width,
            height,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._w = width;
        this._h = height;
        this._fill = new St.Widget({style_class: 'headroom-meter-fill', width: 0, height});
        this._tick = new St.Widget({style_class: 'headroom-meter-tick', width: 2, height: height + 4, y: -2});
        this.add_child(this._fill);
        this.add_child(this._tick);
        this._tick.hide();
    }

    /**
     * @param {number} fraction filled fraction, 0 to 1
     * @param {number|null} elapsed elapsed fraction for the tick, or null
     * @param {boolean} [animate] whether to ease
     */
    set(fraction, elapsed, animate = true) {
        const f = Math.min(1, Math.max(0, fraction));
        // Keep a sliver visible so 1% still reads as "something".
        const width = f > 0 ? Math.max(this._h, Math.round(this._w * f)) : 0;
        this._fill.remove_all_transitions();
        if (animate && this.mapped)
            this._fill.ease({width, duration: EASE_MS, mode: EASE_MODE});
        else
            this._fill.width = width;

        if (elapsed === null || elapsed === undefined) {
            this._tick.hide();
        } else {
            this._tick.show();
            this._tick.x = Math.min(this._w - 2, Math.max(0, Math.round(this._w * elapsed) - 1));
        }
    }

    /** Eases the fill to `width` pixels. */
    easeFillTo(width) {
        this._fill.remove_all_transitions();
        this._fill.ease({width, duration: EASE_MS, mode: EASE_MODE});
    }

    get fill() {
        return this._fill;
    }
});

/**
 * A small line chart of usage over a window. Takes segments of [x, y] points
 * with both axes from 0 to 1 (see sparklineSegments in history.js), and an
 * optional projection: a dashed line from the last point to where usage is
 * heading by the end of the window.
 *
 * Style properties (all optional):
 *   -headroom-line-width   stroke width
 *   -headroom-fill-color   line; the area under it uses the same color, faded
 *   -headroom-track-color  baseline and the 100% guide
 *   -headroom-marker-color "now" line
 */
export const Sparkline = GObject.registerClass({
    GTypeName: 'HeadroomSparkline',
}, class Sparkline extends St.DrawingArea {
    _init(params = {}) {
        super._init(params);
        this._segments = [];
        this._now = -1;
        this._projection = null;
    }

    /**
     * @param {Array<Array<[number, number]>>} segments points to draw
     * @param {number} now x of the current time, or -1 to hide the line
     * @param {[number, number]|null} projection end point of the dashed line
     */
    setData(segments, now = -1, projection = null) {
        this._segments = segments ?? [];
        this._now = now;
        this._projection = projection;
        this.queue_repaint();
    }

    vfunc_style_changed() {
        super.vfunc_style_changed();
        this.queue_repaint();
    }

    vfunc_repaint() {
        const cr = this.get_context();
        const [w, h] = this.get_surface_size();
        const node = this.get_theme_node();
        const fg = node.get_foreground_color();
        const lineWidth = lookupLength(node, '-headroom-line-width', 2);
        const color = lookupColor(node, '-headroom-fill-color') ?? fg;
        const track = lookupColor(node, '-headroom-track-color');

        // Leave room for the stroke so the line is not clipped at 0% or 100%.
        const pad = lineWidth;
        const X = x => pad + x * (w - 2 * pad);
        const Y = y => h - pad - y * (h - 2 * pad);

        // Baseline and the limit.
        cr.setLineWidth(1);
        if (track)
            setSource(cr, track);
        else
            setSource(cr, fg, 0.2);
        cr.moveTo(X(0), Math.round(Y(0)) + 0.5);
        cr.lineTo(X(1), Math.round(Y(0)) + 0.5);
        cr.stroke();
        cr.setDash([2, 3], 0);
        cr.moveTo(X(0), Math.round(Y(1)) + 0.5);
        cr.lineTo(X(1), Math.round(Y(1)) + 0.5);
        cr.stroke();
        cr.setDash([], 0);

        // Where we are in the window.
        if (this._now >= 0) {
            const marker = lookupColor(node, '-headroom-marker-color');
            if (marker)
                setSource(cr, marker);
            else
                setSource(cr, fg, 0.35);
            const x = Math.round(X(Math.min(1, this._now))) + 0.5;
            cr.moveTo(x, Y(1));
            cr.lineTo(x, Y(0));
            cr.stroke();
        }

        cr.setLineCap(1); // CAIRO_LINE_CAP_ROUND
        cr.setLineJoin(1); // CAIRO_LINE_JOIN_ROUND

        for (const seg of this._segments) {
            if (seg.length === 0)
                continue;
            // Area under the line.
            cr.moveTo(X(seg[0][0]), Y(0));
            for (const [x, y] of seg)
                cr.lineTo(X(x), Y(y));
            cr.lineTo(X(seg[seg.length - 1][0]), Y(0));
            cr.closePath();
            setSource(cr, color, 0.18);
            cr.fill();

            // The line itself; a lone reading is drawn as a dot.
            setSource(cr, color);
            cr.setLineWidth(lineWidth);
            if (seg.length === 1) {
                cr.arc(X(seg[0][0]), Y(seg[0][1]), lineWidth, 0, 2 * Math.PI);
                cr.fill();
            } else {
                cr.moveTo(X(seg[0][0]), Y(seg[0][1]));
                for (const [x, y] of seg.slice(1))
                    cr.lineTo(X(x), Y(y));
                cr.stroke();
            }
        }

        // Where usage is heading at the recent rate.
        const last = this._segments.at(-1)?.at(-1);
        if (last && this._projection) {
            setSource(cr, color, 0.7);
            cr.setLineWidth(Math.max(1, lineWidth * 0.75));
            cr.setDash([3, 3], 0);
            cr.moveTo(X(last[0]), Y(last[1]));
            cr.lineTo(X(this._projection[0]), Y(this._projection[1]));
            cr.stroke();
            cr.setDash([], 0);
        }

        cr.$dispose();
    }
});

/**
 * A round, flat icon button for the menu header.
 */
export const IconButton = GObject.registerClass({
    GTypeName: 'HeadroomIconButton',
}, class IconButton extends St.Button {
    _init(iconName, accessibleName) {
        super._init({
            style_class: 'headroom-icon-button',
            can_focus: true,
            track_hover: true,
            accessible_name: accessibleName,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this.icon = new St.Icon({icon_name: iconName, style_class: 'headroom-icon-button-icon'});
        this.child = this.icon;
        this.icon.set_pivot_point(0.5, 0.5);
    }

    /** Spins the icon while `busy` is true. */
    setBusy(busy) {
        if (busy === this._busy)
            return;
        this._busy = busy;
        this.icon.remove_all_transitions();
        if (busy) {
            this.icon.rotation_angle_z = 0;
            this.icon.ease({
                rotation_angle_z: 360,
                duration: 900,
                mode: Clutter.AnimationMode.LINEAR,
                repeatCount: -1,
            });
        } else {
            // Finish the current turn instead of snapping back.
            const angle = this.icon.rotation_angle_z % 360;
            this.icon.rotation_angle_z = angle;
            this.icon.ease({
                rotation_angle_z: 360,
                duration: Math.max(120, (360 - angle) * 1.6),
                mode: Clutter.AnimationMode.EASE_OUT_QUAD,
                onStopped: () => {
                    this.icon.rotation_angle_z = 0;
                },
            });
        }
    }
});
