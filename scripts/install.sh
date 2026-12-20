#!/usr/bin/env bash
# Installs or updates Headroom from the latest GitHub release.
#
#   curl -fsSL https://raw.githubusercontent.com/bowenaguero/headroom/main/scripts/install.sh | bash
#
# Pass a path to a downloaded .zip to install that file instead.
set -euo pipefail

UUID="headroom@bowenaguero.github.io"
REPO="bowenaguero/headroom"
ASSET="${UUID}.shell-extension.zip"

say() { printf '\033[1;36m==>\033[0m %s\n' "$*"; }
die() { printf '\033[1;31merror:\033[0m %s\n' "$*" >&2; exit 1; }

command -v gnome-shell >/dev/null || die "GNOME Shell isn't installed. Headroom is a GNOME Shell extension."
command -v gnome-extensions >/dev/null || die "The gnome-extensions tool is missing. Install your distribution's GNOME Shell extensions package."

version=$(gnome-shell --version | grep -oE '[0-9]+' | head -1)
if [ "${version:-0}" -lt 45 ]; then
    die "Headroom needs GNOME 45 or newer; this is GNOME ${version}."
fi

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

if [ $# -ge 1 ]; then
    zip="$1"
    [ -f "$zip" ] || die "No such file: $zip"
else
    command -v curl >/dev/null || die "curl is needed to download Headroom."
    say "Downloading the latest Headroom release"
    zip="$tmp/$ASSET"
    curl -fsSL -o "$zip" "https://github.com/${REPO}/releases/latest/download/${ASSET}" \
        || die "Download failed. Check your connection, or get the zip from https://github.com/${REPO}/releases"
fi

say "Installing ${UUID}"
gnome-extensions install --force "$zip"

# GNOME 45 does not compile extension schemas itself.
schemas="${XDG_DATA_HOME:-$HOME/.local/share}/gnome-shell/extensions/${UUID}/schemas"
if [ -d "$schemas" ] && command -v glib-compile-schemas >/dev/null; then
    glib-compile-schemas "$schemas" || true
fi

gnome-extensions enable "$UUID" 2>/dev/null || true

state=$(gnome-extensions info "$UUID" 2>/dev/null | sed -n 's/^ *State: *//p' || true)
if [ "$state" = "ACTIVE" ] || [ "$state" = "ENABLED" ]; then
    say "Headroom is installed and running. Look for the ring in your top bar."
else
    say "Headroom is installed and will start the next time you log in."
    echo
    echo "    GNOME only loads new extensions at login, so log out and back in."
    echo "    (On X11 you can press Alt+F2, type r and press Enter instead.)"
    echo
    echo "    Settings: gnome-extensions prefs ${UUID}"
fi
