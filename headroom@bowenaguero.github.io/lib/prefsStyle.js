// SPDX-License-Identifier: MIT
//
// Geist styling for the preferences window. Everything is scoped to the
// window's own class, because the process can show other extensions' windows.

import Adw from 'gi://Adw';
import Gtk from 'gi://Gtk';

import {loadGeist} from './fonts.js';

// Geist tokens; see stylesheet.css for what each one is for.
const LIGHT = {
    bg100: '#ffffff', bg200: '#fafafa', gray100: '#f2f2f2', gray200: '#ebebeb',
    gray400: '#eaeaea', gray500: '#c9c9c9', gray900: '#4d4d4d', gray1000: '#171717', blue700: '#006bff',
};
const DARK = {
    bg100: '#000000', bg200: '#000000', gray100: '#1a1a1a', gray200: '#1f1f1f',
    gray400: '#2e2e2e', gray500: '#454545', gray900: '#a0a0a0', gray1000: '#ededed', blue700: '#006efe',
};

const rules = (w, t) => `
${w} {
    font-family: "Geist", "Adwaita Sans", "Cantarell", sans-serif;
    background-color: ${t.bg200};
    color: ${t.gray1000};
}
${w} headerbar {
    background-color: ${t.bg100};
    box-shadow: inset 0 -1px ${t.gray400};
}
${w} preferencesgroup .heading { font-weight: 600; }
${w} preferencesgroup .dimmed,
${w} preferencesgroup .dim-label,
${w} preferencesgroup .subtitle { color: ${t.gray900}; opacity: 1; }
${w} list.boxed-list {
    background-color: ${t.bg100};
    border-radius: 12px;
    box-shadow: 0 0 0 1px ${t.gray400};
}
${w} list.boxed-list > row {
    background-color: ${t.bg100};
    border-color: ${t.gray400};
}
${w} list.boxed-list > row:first-child { border-top-left-radius: 12px; border-top-right-radius: 12px; }
${w} list.boxed-list > row:last-child { border-bottom-left-radius: 12px; border-bottom-right-radius: 12px; }
${w} list.boxed-list > row.activatable:hover { background-color: ${t.gray100}; }
${w} list.boxed-list button:not(.flat) {
    border-radius: 6px;
    background-color: ${t.bg100};
    box-shadow: inset 0 0 0 1px ${t.gray400};
    font-weight: 500;
}
${w} list.boxed-list button:not(.flat):hover { background-color: ${t.gray100}; }
${w} list.boxed-list button.suggested-action { background-color: ${t.gray1000}; color: ${t.bg100}; box-shadow: none; }
${w} list.boxed-list button.suggested-action:hover { background-color: ${t.gray900}; }
${w} list.boxed-list button.flat { border-radius: 6px; font-weight: 500; }
${w} switch { background-color: ${t.gray500}; }
${w} switch:checked { background-color: ${t.blue700}; }
`;

/**
 * Applies the Geist look to a preferences window, in light and dark.
 *
 * @param {Adw.PreferencesWindow} window the window
 * @param {Gio.File} extensionDir the extension's folder
 */
export function applyGeist(window, extensionDir) {
    loadGeist(window.get_pango_context().get_font_map(), extensionDir);

    const provider = new Gtk.CssProvider();
    const css = rules('window.headroom-prefs', LIGHT) + rules('window.headroom-prefs.headroom-dark', DARK);
    // load_from_string() replaced load_from_data() in GTK 4.12 (GNOME 45).
    provider.load_from_string(css);
    const display = window.get_display();
    Gtk.StyleContext.add_provider_for_display(display, provider, Gtk.STYLE_PROVIDER_PRIORITY_APPLICATION);

    window.add_css_class('headroom-prefs');
    const manager = Adw.StyleManager.get_for_display(display);
    const sync = () => {
        if (manager.dark)
            window.add_css_class('headroom-dark');
        else
            window.remove_css_class('headroom-dark');
    };
    sync();
    const darkId = manager.connect('notify::dark', sync);
    window.connect('close-request', () => {
        manager.disconnect(darkId);
        Gtk.StyleContext.remove_provider_for_display(display, provider);
        return false;
    });
}
