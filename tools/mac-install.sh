#!/bin/bash
# AutoPost Studio — ติดตั้งตัวอัปเดตอัตโนมัติบน Mac (รันครั้งเดียว · รันซ้ำได้ ไม่เสียข้อมูล)
#   curl -fsSL https://raw.githubusercontent.com/kengamp2555/affiliate/main/tools/mac-install.sh | bash
# ทำอะไร:
#   1) โหลด extension ล่าสุดไว้ที่ ~/AutoPostStudio
#   2) ตั้งงานเบื้องหลัง (launchd) เช็ก GitHub ทุก 5 นาที ถ้ามีเวอร์ชันใหม่จะโหลดมาแตกทับให้เอง
#   3) ลงทะเบียนตัวช่วยกับ Chrome ให้ปุ่ม 🔄 ในแผงสั่งอัปเดตได้ทันที
# ถอนการติดตั้ง:
#   launchctl unload ~/Library/LaunchAgents/com.kengamp.autopost-update.plist
#   rm ~/Library/LaunchAgents/com.kengamp.autopost-update.plist
#   rm "~/Library/Application Support/Google/Chrome/NativeMessagingHosts/com.kengamp.autopost.json"
set -e
DIR="$HOME/AutoPostStudio"
REPO="kengamp2555/affiliate"
EXT_ID="khcmfpfabeagmimodmojkdmdfekpeljg"
LABEL="com.kengamp.autopost-update"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
mkdir -p "$DIR" "$HOME/Library/LaunchAgents"

sha=$(curl -fsS -m 15 -H "Accept: application/vnd.github.sha" "https://api.github.com/repos/$REPO/commits/main" 2>/dev/null || true)
[[ "$sha" =~ ^[0-9a-f]{40}$ ]] || sha="main"
for f in update.sh host.sh; do
  curl -fsSL "https://raw.githubusercontent.com/$REPO/$sha/tools/$f" -o "$DIR/.$f"
  chmod +x "$DIR/.$f"
done

# --- launchd job: every 5 minutes ---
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

# --- Native Messaging host for the 🔄 button (Chrome and Chrome-based browsers) ---
for d in "Google/Chrome" "Google/Chrome Beta" "Chromium" "Microsoft Edge" "BraveSoftware/Brave-Browser"; do
  base="$HOME/Library/Application Support/$d"
  [ -d "$base" ] || continue
  mkdir -p "$base/NativeMessagingHosts"
  cat > "$base/NativeMessagingHosts/com.kengamp.autopost.json" <<EOJ
{
  "name": "com.kengamp.autopost",
  "description": "AutoPost Studio updater",
  "path": "$DIR/.host.sh",
  "type": "stdio",
  "allowed_origins": ["chrome-extension://$EXT_ID/"]
}
EOJ
done

# first download now
v=$(/bin/bash "$DIR/.update.sh" | tail -1)
echo ""
echo "✅ ติดตั้งแล้ว: AutoPost Studio v$v อยู่ที่ $DIR"
echo "   อัปเดตเองทุก 5 นาที และกด 🔄 ในแผงเพื่ออัปเดตทันที (ประวัติ: $DIR/.update.log)"
echo ""
echo "ถ้ายังไม่ได้ติดตั้งใน Chrome: chrome://extensions → ลบ AutoPost Studio ตัวเก่า (ถ้ามี)"
echo "→ Load unpacked → เลือกโฟลเดอร์ AutoPostStudio ที่เปิดขึ้นมา"
echo "ถ้าติดตั้งแล้ว: กด ↻ ที่ AutoPost Studio ใน chrome://extensions 1 ครั้ง"
open "$DIR"
