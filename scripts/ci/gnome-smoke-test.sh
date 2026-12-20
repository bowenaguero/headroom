#!/usr/bin/env bash
# Boots a real, headless GNOME Shell, installs the packed extension with the
# project's own installer, and checks that the shell enables, disables and
# re-enables it without errors. Also opens the preferences window.
#
#   scripts/ci/gnome-smoke-test.sh dist/<uuid>.shell-extension.zip [expected-major]
#
# Pass the GNOME major version the job is meant to cover as the second argument
# to fail fast when a container image drifts to another release.
#
# Set ALLOW_UNDECLARED_VERSION=1 to load the extension even when the running
# shell's version is not in metadata.json (used by the canary job).
#
# Run it as root inside a throwaway container: it creates a test user.
set -euo pipefail

ZIP=$(realpath "${1:?usage: $0 <zip> [expected-gnome-major]}")
EXPECTED=${2:-}
HERE=$(cd "$(dirname "$0")" && pwd)
INSTALLER=$(realpath "$HERE/../install.sh")
UUID=$(unzip -p "$ZIP" metadata.json | python3 -c 'import json,sys; print(json.load(sys.stdin)["uuid"])')

# Lines that fail the test: any JS error, a GJS warning, a critical message from
# the extension, or anything that mentions one of its files.
ERROR_PATTERN="JS ERROR|JS WARNING|Gjs-CRITICAL|Gjs-Console-CRITICAL|CRITICAL.*Headroom|${UUID}/"

major=$(gnome-shell --version | grep -oE '[0-9]+' | head -1)
echo "GNOME Shell ${major}, extension ${UUID}"
if [ -n "$EXPECTED" ] && [ "$major" != "$EXPECTED" ]; then
    echo "::error::This job should test GNOME ${EXPECTED} but the image ships GNOME ${major}"
    exit 1
fi

if [ "$(id -u)" -eq 0 ]; then
    id tester >/dev/null 2>&1 || useradd -m tester
    workdir=$(mktemp -d)
    cp "$ZIP" "$workdir/"
    chmod -R a+rX "$workdir"
    runtime=/run/user/$(id -u tester)
    mkdir -p "$runtime" && chown tester: "$runtime" && chmod 700 "$runtime"
    # The shell talks to the system bus (logind, accounts, power); containers
    # have none running, so start one.
    # Without systemd running, logind can't be activated. GNOME Shell falls
    # back to its built-in stand-in when it sees no systemd seats directory.
    rm -rf /run/systemd/seats
    if [ ! -S /run/dbus/system_bus_socket ]; then
        mkdir -p /run/dbus
        dbus-daemon --system --fork
    fi
    # The preferences window runs in its own D-Bus activated process, whose
    # output lands on the session bus's stderr, so capture all of it.
    session_log="$workdir/session.log"
    runuser -u tester -- env -i \
        HOME="/home/tester" PATH="$PATH" LANG=C.UTF-8 XDG_RUNTIME_DIR="$runtime" \
        ALLOW_UNDECLARED_VERSION="${ALLOW_UNDECLARED_VERSION:-0}" \
        dbus-run-session -- bash "$0" "$workdir/$(basename "$ZIP")" "$EXPECTED" \
        2>&1 | tee "$session_log"
    status=${PIPESTATUS[0]}
    [ "$status" -eq 0 ] || exit "$status"
    if grep -nE "$ERROR_PATTERN" "$session_log"; then
        echo "::error::The preferences window or the shell logged errors for the extension"
        exit 1
    fi
    exit 0
fi

# From here on we run as the test user inside a private D-Bus session.
LOG=$(mktemp)
SHELL_PID=
cleanup() {
    [ -n "$SHELL_PID" ] && kill "$SHELL_PID" 2>/dev/null || true
    wait 2>/dev/null || true
}
trap cleanup EXIT

dump_log() {
    echo "::group::GNOME Shell log"
    cat "$LOG"
    echo "::endgroup::"
}

fail() {
    echo "::error::$*"
    dump_log
    exit 1
}

echo "==> Installing with scripts/install.sh"
bash "$INSTALLER" "$ZIP"

gsettings set org.gnome.shell disable-user-extensions false
gsettings set org.gnome.shell enabled-extensions "['${UUID}']"
if [ "${ALLOW_UNDECLARED_VERSION}" = 1 ]; then
    gsettings set org.gnome.shell disable-extension-version-validation true
fi

echo "==> Starting headless GNOME Shell"
args=(--headless --virtual-monitor 1280x800)
help=$(gnome-shell --help 2>&1 || true)
grep -q -- '--wayland ' <<<"$help" && args+=(--wayland)
grep -q -- '--no-x11' <<<"$help" && args+=(--no-x11)
gnome-shell "${args[@]}" >"$LOG" 2>&1 &
SHELL_PID=$!

gdbus wait --session --timeout 90 org.gnome.Shell \
    || fail "GNOME Shell did not come up within 90 seconds"
# The bus name appears a moment before the Extensions object is exported.
for _ in $(seq 1 60); do
    grep -q 'interface org.gnome.Shell.Extensions' < <(gdbus introspect --session \
        --dest org.gnome.Shell --object-path /org/gnome/Shell 2>/dev/null) && break
    sleep 0.5
done

ext_dbus() {
    gdbus call --session --dest org.gnome.Shell \
        --object-path /org/gnome/Shell \
        --method "org.gnome.Shell.Extensions.$1" "$UUID"
}

state() {
    ext_dbus GetExtensionInfo | grep -oE "'state': <[0-9.]+>" | grep -oE '[0-9]+' | head -1
}

ext_error() {
    gdbus call --session --dest org.gnome.Shell \
        --object-path /org/gnome/Shell \
        --method org.gnome.Shell.Extensions.GetExtensionErrors "$UUID"
}

# ExtensionState: 1 is ENABLED/ACTIVE, 2 is DISABLED/INACTIVE, 3 is ERROR,
# 4 is OUT_OF_DATE (same numbers on GNOME 45 to 49).
wait_for_state() {
    local want=$1 what=$2 s=
    # Early in startup the shell can briefly report a transient state, so keep
    # polling, but stop as soon as the shell records an actual error.
    for _ in $(seq 1 90); do
        s=$(state 2>/dev/null || true)
        [ "$s" = "$want" ] && return 0
        if [ "$s" = 3 ] && grep -q "'[^']" < <(ext_error 2>/dev/null); then
            break
        fi
        sleep 0.5
    done
    echo "GetExtensionInfo: $(ext_dbus GetExtensionInfo || true)"
    echo "GetExtensionErrors: $(ext_error || true)"
    fail "Extension did not become ${what} (state ${s:-unknown})"
}

echo "==> Waiting for the extension to be enabled"
wait_for_state 1 enabled
sleep 3  # let the first refresh and the indicator settle

echo "==> Disabling and re-enabling"
ext_dbus DisableExtension >/dev/null
wait_for_state 2 disabled
ext_dbus EnableExtension >/dev/null
wait_for_state 1 enabled
sleep 2

echo "==> Opening the preferences window"
gdbus call --session --dest org.gnome.Shell \
    --object-path /org/gnome/Shell \
    --method org.gnome.Shell.Extensions.OpenExtensionPrefs "$UUID" '' '{}' >/dev/null \
    || fail "OpenExtensionPrefs failed"
sleep 5

ext_dbus DisableExtension >/dev/null
wait_for_state 2 disabled
sleep 1

echo "==> Checking the log"
# Any JS error, or a GJS warning that names one of the extension's files, fails
# the test. Unrelated shell noise in a headless container is ignored.
if grep -nE "$ERROR_PATTERN" "$LOG"; then
    fail "GNOME Shell logged errors or warnings while running the extension"
fi

dump_log
echo "Smoke test passed on GNOME Shell ${major}"
