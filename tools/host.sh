#!/bin/bash
# Chrome Native Messaging host "com.kengamp.autopost": the extension's 🔄 button asks it to run
# the updater now. Protocol: 4-byte little-endian length + JSON, both ways.
DIR="$HOME/AutoPostStudio"
len=$(head -c 4 | od -An -tu4 | tr -d ' ')
[ -n "$len" ] && [ "$len" -gt 0 ] && head -c "$len" > /dev/null
v=$(/bin/bash "$DIR/.update.sh" 2>/dev/null | tail -1)
last=$(tail -1 "$DIR/.update.log" 2>/dev/null | tr -d '"\\')
out="{\"ok\":true,\"version\":\"$v\",\"last\":\"$last\"}"
n=${#out}
printf "\\$(printf %03o $((n & 255)))\\$(printf %03o $(((n >> 8) & 255)))\\000\\000"
printf '%s' "$out"
