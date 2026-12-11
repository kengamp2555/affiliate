#!/bin/bash
# Chrome Native Messaging host "com.kengamp.autopost": the extension's 🔄 button asks it to run
# the updater now. Protocol: 4-byte little-endian length + JSON, both ways.
DIR="$HOME/AutoPostStudio"
# The request itself is not needed (it is always "update"), so stdin is left unread:
# macOS head/od read ahead in blocks and would wait forever on Chrome's open pipe.
v=$(/bin/bash "$DIR/.update.sh" 2>/dev/null | tail -1)
last=$(tail -1 "$DIR/.update.log" 2>/dev/null | tr -d '"\\')
out="{\"ok\":true,\"version\":\"$v\",\"last\":\"$last\"}"
n=${#out}
printf "\\$(printf %03o $((n & 255)))\\$(printf %03o $(((n >> 8) & 255)))\\000\\000"
printf '%s' "$out"
