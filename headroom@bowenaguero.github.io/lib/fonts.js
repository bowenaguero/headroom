// SPDX-License-Identifier: MIT
//
// Makes the bundled Geist typeface available to this process, without
// installing anything on the system.

const FAMILY = 'Geist';
const FILES = ['Geist-Regular.ttf', 'Geist-Medium.ttf', 'Geist-SemiBold.ttf'];

let loaded = false;

/**
 * Adds Geist to a font map. Needs Pango 1.56, which comes with GNOME 48; on
 * older versions the text uses Geist if it is installed, or the system font.
 *
 * @param {Pango.FontMap} fontMap font map the text is drawn with
 * @param {Gio.File} extensionDir the extension's folder
 */
export function loadGeist(fontMap, extensionDir) {
    if (loaded || !fontMap?.add_font_file)
        return;
    loaded = true;
    if (fontMap.list_families().some(f => f.get_name() === FAMILY))
        return;
    try {
        const dir = extensionDir.get_child('fonts');
        for (const name of FILES)
            fontMap.add_font_file(dir.get_child(name).get_path());
    } catch (e) {
        console.error(`Headroom: could not load the Geist font: ${e.message}`);
    }
}
