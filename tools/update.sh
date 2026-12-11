#!/bin/bash
# AutoPost Studio updater (installed as ~/AutoPostStudio/.update.sh, run every 5 min by launchd
# and on demand by the 🔄 button through .host.sh). Prints the version on disk when done.
DIR="$HOME/AutoPostStudio"
REPO="kengamp2555/affiliate"
ver() { sed -n 's/.*"version": *"\([^"]*\)".*/\1/p' | head -1; }

# one run at a time
LOCK="$DIR/.update.lock"
for i in 1 2 3 4 5 6 7 8 9 10; do mkdir "$LOCK" 2>/dev/null && break; sleep 2; done
trap 'rmdir "$LOCK" 2>/dev/null' EXIT

# Latest commit id → immutable raw URLs (the plain main/ URL can be cached for minutes)
sha=$(curl -fsS -m 15 -H "Accept: application/vnd.github.sha" "https://api.github.com/repos/$REPO/commits/main" 2>/dev/null)
[[ "$sha" =~ ^[0-9a-f]{40}$ ]] || sha="main"
BASE="https://raw.githubusercontent.com/$REPO/$sha"

remote=$(curl -fsSL -m 15 "$BASE/autopost-studio/version.json" 2>/dev/null | ver)
current=$(ver 2>/dev/null < "$DIR/manifest.json")
if [ -n "$remote" ] && [ "$remote" != "$current" ]; then
  tmp=$(mktemp -d)
  if curl -fsSL -m 60 "$BASE/autopost-studio/autopost-studio.zip" -o "$tmp/a.zip" \
     && unzip -qo "$tmp/a.zip" -d "$tmp/x" \
     && [ "$(ver < "$tmp/x/manifest.json")" = "$remote" ]; then
    # everything first, manifest.json last (the extension reloads when it sees the new version)
    mv "$tmp/x/manifest.json" "$tmp/manifest.json"
    cp -R "$tmp/x/." "$DIR/"
    cp "$tmp/manifest.json" "$DIR/manifest.json"
    echo "$(date '+%F %T') ${current:-none} -> $remote" >> "$DIR/.update.log"
  fi
  rm -rf "$tmp"
fi

# keep the updater and the 🔄 helper themselves up to date
for f in update.sh host.sh; do
  t=$(mktemp)
  if curl -fsSL -m 15 "$BASE/tools/$f" -o "$t" 2>/dev/null && head -1 "$t" | grep -q '^#!/bin/bash' && ! cmp -s "$t" "$DIR/.$f"; then
    cp "$t" "$DIR/.$f"; chmod +x "$DIR/.$f"
  fi
  rm -f "$t"
done

ver < "$DIR/manifest.json"
