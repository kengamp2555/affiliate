#!/bin/bash
# Chrome Native Messaging host "com.kengamp.autopost". Protocol: 4-byte little-endian length + JSON, both ways.
#   {"cmd":"update"}        → run the updater now (🔄 button)
#   {"cmd":"shopeeVideo",…} → start posting a clip to Shopee Video on the iPhone (iphone/post-shopee.mjs), returns at once
#   {"cmd":"shopeeStatus"}  → progress of that job (~/AutoPostPhone/status.json)
#   {"cmd":"say","text":…,"voice":"Kanya","rate":"190"} → the Mac's Thai voice as AAC, {"ok":true,"mime":"audio/mp4","audio":"<base64>"}
#   {"cmd":"readChunk","path":…,"offset":N,"len":N} → base64 of a piece of a file under ~/Downloads/AutoPostClips
#      (offset/len multiples of 65536; replies stay under Chrome's 1 MB host-message limit) — used for Flow videos
#      Chrome downloaded itself when the extension could not fetch them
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
  say)
    t=$(mktemp -d "${TMPDIR:-/tmp}/apsay.XXXXXX")
    printf '%s' "$msg" > "$t/m.json"
    if ! plutil -extract text raw -o "$t/text.txt" "$t/m.json" 2>/dev/null; then
      reply '{"ok":false,"error":"อ่านข้อความที่จะพูดไม่ได้"}'; rm -rf "$t"; exit 0
    fi
    voice=$(plutil -extract voice raw -o - "$t/m.json" 2>/dev/null); [ -z "$voice" ] && voice="Kanya"
    rate=$(plutil -extract rate raw -o - "$t/m.json" 2>/dev/null | tr -cd '0-9'); [ -z "$rate" ] && rate=190
    if ! say -v '?' | grep -q "^$voice "; then
      reply "{\"ok\":false,\"error\":\"เครื่องนี้ยังไม่มีเสียงไทย $voice: ตั้งค่าระบบ → การช่วยการเข้าถึง → เนื้อหาที่พูด → เสียงของระบบ → จัดการเสียง → ไทย → ดาวน์โหลด $voice\"}"
      rm -rf "$t"; exit 0
    fi
    if say -v "$voice" -r "$rate" -f "$t/text.txt" -o "$t/out.m4a" --file-format=m4af --data-format=aac 2>"$t/err" && [ -s "$t/out.m4a" ]; then
      reply "{\"ok\":true,\"mime\":\"audio/mp4\",\"audio\":\"$(base64 -i "$t/out.m4a" | tr -d '\n')\"}"
    else
      e=$(tr -d '"\\\n' < "$t/err" | cut -c1-150)
      reply "{\"ok\":false,\"error\":\"say ล้มเหลว: $e\"}"
    fi
    rm -rf "$t"
    ;;
  readChunk)
    t=$(mktemp -d "${TMPDIR:-/tmp}/apread.XXXXXX")
    printf '%s' "$msg" > "$t/m.json"
    f=$(plutil -extract path raw -o - "$t/m.json" 2>/dev/null)
    off=$(plutil -extract offset raw -o - "$t/m.json" 2>/dev/null | tr -cd '0-9'); [ -z "$off" ] && off=0
    ln=$(plutil -extract len raw -o - "$t/m.json" 2>/dev/null | tr -cd '0-9'); [ -z "$ln" ] && ln=589824
    rm -rf "$t"
    case "$f" in
      "$HOME/Downloads/AutoPostClips/"*) ;;
      *) reply '{"ok":false,"error":"อ่านได้เฉพาะไฟล์ใน Downloads/AutoPostClips"}'; exit 0 ;;
    esac
    case "$f" in *..*) reply '{"ok":false,"error":"path ไม่ถูกต้อง"}'; exit 0 ;; esac
    [ -f "$f" ] || { reply '{"ok":false,"error":"ไม่พบไฟล์"}'; exit 0; }
    [ "$ln" -gt 589824 ] && ln=589824
    size=$(stat -f%z "$f")
    b=$(dd if="$f" bs=65536 skip=$((off / 65536)) count=$((ln / 65536)) 2>/dev/null | base64 | tr -d '\n')
    reply "{\"ok\":true,\"size\":$size,\"b64\":\"$b\"}"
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
