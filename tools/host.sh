#!/bin/bash
# Chrome Native Messaging host "com.kengamp.autopost". Protocol: 4-byte little-endian length + JSON, both ways.
#   {"cmd":"update"}        → run the updater now (🔄 button)
#   {"cmd":"shopeeVideo",…} → start posting a clip to Shopee Video on the iPhone (iphone/post-shopee.mjs), returns at once
#   {"cmd":"shopeeStatus"}  → progress of that job (~/AutoPostPhone/status.json)
DIR="$HOME/AutoPostStudio"
PHONE="$HOME/AutoPostPhone"
export PATH="/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin:$PATH"

reply() {
  local out="$1" n
  n=$(printf '%s' "$out" | wc -c | tr -d ' ')
  printf "\\$(printf %03o $((n & 255)))\\$(printf %03o $(((n >> 8) & 255)))\\$(printf %03o $(((n >> 16) & 255)))\\000"
  printf '%s' "$out"
}

# Read exactly one message. dd bs=1 never reads ahead (head/od would wait on Chrome's open pipe).
len=$(dd bs=1 count=4 2>/dev/null | od -An -tu4 | tr -d ' \n')
msg=""
[ -n "$len" ] && [ "$len" -gt 0 ] 2>/dev/null && msg=$(dd bs=1 count="$len" 2>/dev/null)

cmd=$(printf '%s' "$msg" | sed -n 's/^{"cmd" *: *"\([A-Za-z]*\)".*/\1/p')
case "$cmd" in
  shopeeVideo)
    mkdir -p "$PHONE/jobs"
    job="$PHONE/jobs/$(date +%s)-$$.json"
    printf '%s' "$msg" > "$job"
    node=$(command -v node)
    if [ -z "$node" ] || [ ! -f "$PHONE/config.json" ]; then
      reply '{"ok":false,"error":"ยังไม่ได้ติดตั้งชุดควบคุม iPhone บน Mac นี้"}'; exit 0
    fi
    printf '{"state":"running","msg":"เริ่มงาน…","at":%s000}' "$(date +%s)" > "$PHONE/status.json"
    nohup "$node" "$DIR/iphone/post-shopee.mjs" "$job" </dev/null >>"$PHONE/post.log" 2>&1 &
    disown 2>/dev/null
    reply '{"ok":true,"queued":true}'
    ;;
  shopeeStatus)
    s=$(cat "$PHONE/status.json" 2>/dev/null)
    [ -z "$s" ] && s='{"state":"none"}'
    reply "$s"
    ;;
  *)
    v=$(/bin/bash "$DIR/.update.sh" 2>/dev/null | tail -1)
    last=$(tail -1 "$DIR/.update.log" 2>/dev/null | tr -d '"\\')
    reply "{\"ok\":true,\"version\":\"$v\",\"last\":\"$last\"}"
    ;;
esac
