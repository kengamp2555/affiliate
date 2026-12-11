#!/bin/bash
# AutoPost Studio — ติดตั้งตัวอัปเดตอัตโนมัติบน Mac (รันครั้งเดียว)
#   curl -fsSL https://raw.githubusercontent.com/kengamp2555/affiliate/main/tools/mac-install.sh | bash
# ทำอะไร:
#   1) โหลด extension ล่าสุดไว้ที่ ~/AutoPostStudio
#   2) ตั้งงานเบื้องหลัง (launchd) เช็ก GitHub ทุก 5 นาที ถ้ามีเวอร์ชันใหม่จะโหลดมาแตกทับให้เอง
#      แล้ว extension จะรีโหลดตัวเองภายใน ~1 นาที
# ถอนการติดตั้ง:
#   launchctl unload ~/Library/LaunchAgents/com.kengamp.autopost-update.plist
#   rm ~/Library/LaunchAgents/com.kengamp.autopost-update.plist
set -e
DIR="$HOME/AutoPostStudio"
LABEL="com.kengamp.autopost-update"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
mkdir -p "$DIR" "$HOME/Library/LaunchAgents"

# --- the updater (runs every 5 minutes) ---
cat > "$DIR/.update.sh" <<'EOS'
#!/bin/bash
DIR="$HOME/AutoPostStudio"
BASE="https://raw.githubusercontent.com/kengamp2555/affiliate/main/autopost-studio"
ver() { sed -n 's/.*"version": *"\([^"]*\)".*/\1/p' | head -1; }
remote=$(curl -fsSL "$BASE/version.json?t=$(date +%s)" 2>/dev/null | ver)
current=$(ver 2>/dev/null < "$DIR/manifest.json")
[ -n "$remote" ] || exit 0
[ "$remote" = "$current" ] && exit 0
tmp=$(mktemp -d)
if curl -fsSL "$BASE/autopost-studio.zip?t=$(date +%s)" -o "$tmp/a.zip" \
   && unzip -qo "$tmp/a.zip" -d "$tmp/x" \
   && [ "$(ver < "$tmp/x/manifest.json")" = "$remote" ]; then
  # copy everything, manifest.json last (the extension reloads when it sees the new version)
  mv "$tmp/x/manifest.json" "$tmp/manifest.json"
  cp -R "$tmp/x/." "$DIR/"
  cp "$tmp/manifest.json" "$DIR/manifest.json"
  echo "$(date '+%F %T') ${current:-none} -> $remote" >> "$DIR/.update.log"
fi
rm -rf "$tmp"
EOS
chmod +x "$DIR/.update.sh"

# --- launchd job ---
cat > "$PLIST" <<EOP
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key><array><string>/bin/bash</string><string>$DIR/.update.sh</string></array>
  <key>StartInterval</key><integer>300</integer>
  <key>RunAtLoad</key><true/>
</dict></plist>
EOP
launchctl unload "$PLIST" 2>/dev/null || true
launchctl load "$PLIST"

# first download now
/bin/bash "$DIR/.update.sh"
v=$(sed -n 's/.*"version": *"\([^"]*\)".*/\1/p' "$DIR/manifest.json" | head -1)
echo ""
echo "✅ ติดตั้งแล้ว: AutoPost Studio v$v อยู่ที่ $DIR"
echo "   ตัวอัปเดตจะเช็ก GitHub ทุก 5 นาที (ประวัติ: $DIR/.update.log)"
echo ""
echo "ขั้นต่อไป (ครั้งเดียว): Chrome → chrome://extensions → ลบ AutoPost Studio ตัวเก่า (ถ้ามี)"
echo "→ Load unpacked → เลือกโฟลเดอร์ AutoPostStudio ที่เปิดขึ้นมา"
open "$DIR"
