#!/usr/bin/env bash
# Installs what the GNOME test jobs need inside a distribution container:
# GJS with the libraries the extension imports, a GNOME Shell that can run
# headless, and the small tools the test scripts use.
#
# Works on Debian/Ubuntu, Fedora (including releases that have reached end of
# life and moved to the archive) and Arch Linux.
set -euo pipefail

# shellcheck source=/dev/null
. /etc/os-release
echo "Installing test dependencies on ${PRETTY_NAME}"

case "${ID}" in
    debian|ubuntu)
        export DEBIAN_FRONTEND=noninteractive
        apt-get update -q
        apt-get install -y -q --no-install-recommends \
            ca-certificates dbus dbus-user-session dconf-gsettings-backend \
            gjs gir1.2-soup-3.0 gir1.2-secret-1 libglib2.0-bin \
            gnome-shell gnome-shell-extension-prefs libgl1-mesa-dri \
            make passwd python3 unzip util-linux zip
        ;;
    fedora)
        dnf_opts=(-y --setopt=install_weak_deps=False --disablerepo='*cisco*')
        if ! dnf "${dnf_opts[@]}" makecache; then
            # End-of-life releases leave the mirror network and live on the
            # archive server instead.
            echo "Mirrors unavailable for Fedora ${VERSION_ID}; switching to the archive"
            sed -i \
                -e 's/^metalink=/#metalink=/' \
                -e 's|^#baseurl=http://download.example/pub/fedora/linux|baseurl=https://archives.fedoraproject.org/pub/archive/fedora/linux|' \
                /etc/yum.repos.d/fedora*.repo
            dnf "${dnf_opts[@]}" makecache
        fi
        dnf "${dnf_opts[@]}" install \
            dbus-daemon dconf glib2 gjs libsoup3 libsecret \
            gnome-shell mesa-dri-drivers \
            make python3 shadow-utils unzip util-linux zip
        ;;
    arch)
        pacman -Syu --noconfirm --needed \
            dbus dconf glib2 gjs libsoup3 libsecret gnome-shell mesa \
            make python unzip util-linux zip
        ;;
    *)
        echo "Unsupported distribution: ${ID}" >&2
        exit 1
        ;;
esac

gnome-shell --version
gjs --version
