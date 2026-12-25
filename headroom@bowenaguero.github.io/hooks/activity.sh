#!/bin/sh
# SPDX-License-Identifier: MIT
#
# Run by Claude Code's hooks as `sh activity.sh <event>`, with the event as
# JSON on standard input. Notes what the session is doing in a small file that
# Headroom reads: sessions/<session id>.json, next to this script.
#
# Only the event, tool name, session id, folder, path of the session's log,
# process id and times are kept. Prompts, commands, file contents and replies
# are read past and never saved. It prints nothing and always succeeds, so it
# can't affect Claude Code.

LC_ALL=C
export LC_ALL
umask 077
event=$1
dir=${0%/*}/sessions

# The fields needed come before the large ones. Stop is the exception: its
# list of background tasks comes last.
if [ "$event" = Stop ]; then
    input=$(cat)
else
    input=$(head -c 8192; cat >/dev/null)
fi

# The first "name":"value" in the input, still escaped as JSON. A copy inside
# a prompt or a command can't match, because its quotes are escaped.
field() {
    printf '%s\n' "$input" | grep -oE "\"$1\":\"([^\"\\\\]|\\\\.)*\"" | head -n 1 |
        sed -e "s/^\"$1\":\"//" -e 's/"$//'
}

# A name made only of safe characters, or nothing.
word() {
    field "$1" | grep -E '^[A-Za-z0-9_.-]{1,128}$'
}

session=$(word session_id)
[ -n "$session" ] || exit 0
file=$dir/$session.json

if [ "$event" = SessionEnd ]; then
    rm -f "$file"
    exit 0
fi

now=$(date +%s)
started=0
tool=
detail=
old=$(cat "$file" 2>/dev/null)
kept=$(printf '%s\n' "$old" | sed -n 's/.*"started":\([0-9]\{1,\}\).*/\1/p')
[ -n "$kept" ] && started=$kept

case $event in
SessionStart)
    # Claude Code also starts a session again after compacting it.
    [ "$(word source)" = compact ] && exit 0
    started=0
    ;;
UserPromptSubmit)
    started=$now
    ;;
PreToolUse | PostToolUse | PostToolUseFailure | PermissionRequest)
    tool=$(word tool_name)
    [ "$started" = 0 ] && started=$now
    ;;
Notification)
    detail=$(word notification_type)
    case $detail in
    permission_prompt | elicitation_dialog | elicitation_url_dialog) ;;
    *) exit 0 ;;
    esac
    # Which tool is asking is only in the event before this one.
    tool=$(printf '%s\n' "$old" | sed -n 's/.*"tool":"\([^"]*\)".*/\1/p')
    ;;
PreCompact | PostCompact)
    detail=$(word trigger)
    [ "$started" = 0 ] && started=$now
    ;;
Stop)
    # Subagents still at work wake the session again when they finish.
    if printf '%s\n' "$input" | grep -qE '"background_tasks":\[.*"type":"(subagent|workflow)"'; then
        detail=background
    fi
    ;;
StopFailure)
    detail=$(word error)
    ;;
Interrupt) ;;
*)
    exit 0
    ;;
esac

mkdir -p "$dir" 2>/dev/null || exit 0
temp=$dir/.$session.$$
printf '{"v":1,"event":"%s","tool":"%s","detail":"%s","session":"%s","cwd":"%s","log":"%s","pid":%s,"started":%s,"at":%s}\n' \
    "$event" "$tool" "$detail" "$session" "$(field cwd)" "$(field transcript_path)" "$PPID" "$started" "$now" >"$temp" 2>/dev/null &&
    mv -f "$temp" "$file" 2>/dev/null
exit 0
