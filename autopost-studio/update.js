/* ---------- เช็กเวอร์ชันใหม่ ----------
   ไฟล์อยู่ใน repo kengamp2555/affiliate โฟลเดอร์ autopost-studio/
   version.json = {"version":"x.y.z","zip":"…/autopost-studio.zip","notes":"…"} */
const VER = chrome.runtime.getManifest().version;
const VER_URL = "https://raw.githubusercontent.com/kengamp2555/affiliate/main/autopost-studio/version.json";
const EXT_NAME = "AutoPost Studio";

// true ถ้า a ใหม่กว่า b (เทียบ x.y.z ทีละหลัก)
const newer = (a, b) => {
  const x = String(a).split(".").map(Number), y = String(b).split(".").map(Number);
  for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
  return false;
};

// คืนค่า {version, zip, notes} ถ้ามีเวอร์ชันใหม่ ไม่งั้น null (เช็กจริงทุก 6 ชม. หรือเมื่อ force)
async function checkUpdate(force) {
  const { updCheckedAt, update } = await chrome.storage.local.get(["updCheckedAt", "update"]);
  if (!force && updCheckedAt && Date.now() - updCheckedAt < 6 * 3600e3)
    return update && newer(update.version, VER) ? update : null;
  await chrome.storage.local.set({ updCheckedAt: Date.now() });
  try {
    const j = await (await fetch(VER_URL + "?t=" + Date.now(), { cache: "no-store" })).json();
    const upd = j && j.version && newer(j.version, VER) ? { version: j.version, zip: j.zip, notes: j.notes || "" } : null;
    await chrome.storage.local.set({ update: upd });
    const { notifiedVersion } = await chrome.storage.local.get("notifiedVersion");
    if (upd && notifiedVersion !== upd.version) {
      await chrome.storage.local.set({ notifiedVersion: upd.version });
      chrome.notifications.create("upd", {
        type: "basic", iconUrl: "icon128.png",
        title: "🔔 " + EXT_NAME + " มีเวอร์ชันใหม่ " + upd.version,
        message: (upd.notes || "") + " · เปิดแผงด้านข้าง → ดาวน์โหลด",
        priority: 1
      });
    }
    return upd;
  } catch (e) {
    return update && newer(update.version, VER) ? update : null;
  }
}
