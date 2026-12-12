importScripts("update.js", "affiliate.js", "grab.js", "ai.js", "shopee-api.js", "clips.js", "fbpost.js");

// Toolbar icon opens the side panel
chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});

function ensureAlarm() {
  chrome.alarms.create("tick", { delayInMinutes: 0.2, periodInMinutes: 1 });
}
chrome.runtime.onInstalled.addListener(() => {
  ensureAlarm();
  // After install/update, drop the old "new version" notice and check again
  chrome.storage.local.set({ update: null, updCheckedAt: 0 }).then(() => checkUpdate(true));
  chrome.storage.local.get("justUpdated").then(({ justUpdated: j }) => {
    if (j && j.to === VER && Date.now() - j.at < 10 * 60e3)
      chrome.notifications.create("updated", { type: "basic", iconUrl: "icon128.png",
        title: "✅ AutoPost Studio อัปเดตเป็น v" + VER + " แล้ว", message: "อัปเดตอัตโนมัติจาก GitHub", priority: 0 });
  });
});
chrome.runtime.onStartup.addListener(ensureAlarm);
chrome.alarms.get("tick").then(a => { if (!a) ensureAlarm(); });
chrome.alarms.onAlarm.addListener(a => {
  if (a.name === "tick") { queueTick(); checkUpdate(); reloadIfFilesChanged(); }
});

// ---------- 🔄 Update now: ask the Mac helper (Native Messaging host, installed by tools/mac-install.sh)
// to download the latest version, then reload if the files changed.
async function updateNow() {
  let host = null;
  try {
    host = await Promise.race([
      chrome.runtime.sendNativeMessage("com.kengamp.autopost", { cmd: "update" }),
      new Promise((_, no) => setTimeout(() => no(new Error("ตัวอัปเดตในเครื่องไม่ตอบภายใน 90 วินาที")), 90000))
    ]);
  } catch (e) {
    host = { error: String(e?.message || e) };
  }
  const disk = host?.version || "";
  if (disk && disk !== VER) {
    await chrome.storage.session.set({ busyUntil: 0 });
    setTimeout(reloadIfFilesChanged, 300);       // let the side panel get the answer first
    return { reloading: true, version: disk };
  }
  return { host: !host?.error, version: disk || VER, error: host?.error };
}

// ---------- Auto-reload: the Mac updater (tools/mac-install.sh) replaces the files on disk;
// when manifest.json on disk has a different version than the running one, reload ourselves.
async function reloadIfFilesChanged() {
  try {
    const disk = await (await fetch(chrome.runtime.getURL("manifest.json") + "?t=" + Date.now(), { cache: "no-store" })).json();
    if (!disk.version || disk.version === VER) return;
    const { busyUntil = 0 } = await chrome.storage.session.get("busyUntil");
    if (busyUntil > Date.now()) return;          // side panel is in the middle of a search / batch
    await chrome.storage.local.set({ justUpdated: { from: VER, to: disk.version, at: Date.now() } });
    chrome.runtime.reload();
  } catch (e) {}
}

// ---------- Post queue: notify when a post is due ----------
async function queueTick() {
  const { queue = [] } = await chrome.storage.local.get("queue");
  const now = Date.now();
  let changed = false;
  for (const q of queue) {
    if (q.status === "wait" && q.at <= now) {
      q.status = "due";
      changed = true;
      if (q.clipId && q.platform === "telegram") {   // fully automatic: send the clip to the phone
        try { await postClip(q.clipId, "telegram"); q.status = "done"; q.note = "ส่งเข้ามือถือแล้ว"; continue; }
        catch (e) { q.note = "ส่งไม่สำเร็จ: " + (e.message || e); }
      }
      const P = PLATFORMS[q.platform] || CLIP_TARGETS[q.platform] || {};
      chrome.notifications.create("q:" + q.id, {
        type: "basic", iconUrl: "icon128.png",
        title: `⏰ ถึงเวลาโพสต์ ${P.name || q.platform}`,
        message: (q.title || "").slice(0, 90) + (q.note ? "\n⚠️ " + q.note : q.clipId ? "\nกดเพื่อเปิดหน้าโพสต์ ระบบจะแนบคลิปและใส่แคปชันให้" : "\nกดเพื่อเปิดหน้าโพสต์ (แคปชันอยู่ในแผงด้านข้าง)"),
        priority: 2, requireInteraction: true
      });
    }
  }
  if (changed) {
    await chrome.storage.local.set({ queue });
    updateBadge(queue);
  }
}
function updateBadge(queue) {
  const n = queue.filter(q => q.status === "due").length;
  chrome.action.setBadgeText({ text: n ? String(n) : "" });
  chrome.action.setBadgeBackgroundColor({ color: "#dc2626" });
}
chrome.notifications.onClicked.addListener(async (id) => {
  chrome.notifications.clear(id);
  if (id.startsWith("q:")) {
    const { queue = [] } = await chrome.storage.local.get("queue");
    const q = queue.find(x => x.id === id.slice(2));
    if (q?.clipId) return postClip(q.clipId, q.platform).catch(e => chrome.notifications.create({ type: "basic", iconUrl: "icon128.png", title: "โพสต์คลิปไม่สำเร็จ", message: String(e.message || e) }));
    const url = q && PLATFORMS[q.platform]?.upload;
    if (url) chrome.tabs.create({ url });
  }
});

// ---------- 📤 Post a finished clip (stored in IndexedDB by the clip page) ----------
async function postClip(id, platform) {
  const c = await getClip(id);
  if (!c) throw new Error("ไม่เจอไฟล์คลิปนี้แล้ว (เก็บไว้ 40 คลิปล่าสุด) — ทำคลิปใหม่จากหน้า 🎬");
  // use the product's current affiliate link (it may have been made after the clip); make one if missing
  const { products = [], settings = {} } = await chrome.storage.local.get(["products", "settings"]);
  const p = products.find(x => x.id === c.productId);
  c.link = p?.link || c.link || "";
  if (!c.link && /^https?:/.test(p?.url || "")) {
    const r = await makeAffiliateLink(p.url, settings.subId).catch(e => ({ error: e.message }));
    if (r.link) { c.link = r.link; p.link = r.link; await chrome.storage.local.set({ products }); }
  }
  if (c.link) await putClip(c);
  if (platform === "telegram") { await tgSendClip(c); return { ok: true }; }
  if (platform === "fbreels") return postFacebook(c);
  throw new Error("ไม่รู้จักแพลตฟอร์ม " + platform);
}
async function postFacebook(c) {
  const tab = await chrome.tabs.create({ url: "https://www.facebook.com/reels/create", active: true });
  await new Promise((resolve) => {
    const done = (id, info) => { if (id === tab.id && info.status === "complete") { chrome.tabs.onUpdated.removeListener(done); resolve(); } };
    chrome.tabs.onUpdated.addListener(done);
    setTimeout(resolve, 30000);
  });
  const buf = new Uint8Array(await c.blob.arrayBuffer());
  let bin = "";
  for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
  const mime = c.mime || c.blob.type || "video/mp4";
  const name = `clip-${c.productId || c.id}.${/mp4/.test(mime) ? "mp4" : "webm"}`;
  // not awaited: the page script keeps waiting for the description box while the owner clicks "ถัดไป"
  const { settings = {} } = await chrome.storage.local.get("settings");
  const addProduct = settings.fbAddProduct !== false;
  const opts = {
    link: c.link || "", addProduct, autoPost: !!settings.fbAutoPost,
    linkName: (c.title || "").replace(/[\[【(（][^\]】)）]*[\]】)）]/g, " ").replace(/\s+/g, " ").trim().slice(0, 60)
  };
  // the link goes into Facebook's "เพิ่มสินค้า" box → keep it out of the caption
  const text = addProduct && c.link ? (c.caption || "") : clipPostText(c);
  chrome.scripting.executeScript({ target: { tabId: tab.id }, func: fbAttachClipInPage, args: [btoa(bin), mime.split(";")[0], name, text, opts] }).catch(() => {});
  return { ok: true, tabId: tab.id };
}

// ---------- Grab product from the active tab ----------
async function grabActiveTab() {
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (!tab || !/^https?:/.test(tab.url || "")) return { error: "เปิดหน้าสินค้า (Shopee / TikTok Shop / Lazada) ในแท็บนี้ก่อน" };
  try {
    const [res] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: grabProductInPage });
    const p = res?.result;
    if (!p || !p.ok) return { error: "ไม่เจอข้อมูลสินค้าในหน้านี้ ลองเลื่อนหน้าให้โหลดครบแล้วกดใหม่" };
    return { product: p };
  } catch (e) {
    return { error: "อ่านหน้านี้ไม่ได้: " + (e.message || e) };
  }
}

// Open a product page in a background tab, read it (more images / description), close it
async function grabUrl(url) {
  if (!/^https?:/.test(url || "")) return { error: "ไม่มีลิงก์หน้าสินค้า" };
  const tab = await chrome.tabs.create({ url, active: false });
  try {
    await new Promise((resolve) => {
      const done = (id, info) => { if (id === tab.id && info.status === "complete") { chrome.tabs.onUpdated.removeListener(done); resolve(); } };
      chrome.tabs.onUpdated.addListener(done);
      setTimeout(resolve, 20000);
    });
    let best = null;
    for (let i = 0; i < 4; i++) {           // the page renders late: read a few times, keep the richest
      await new Promise(r => setTimeout(r, 2500));
      const [res] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: grabProductInPage }).catch(() => [{}]);
      const p = res?.result;
      if (p?.ok && (!best || p.images.length > best.images.length)) best = p;
      if (best?.images.length >= 5) break;
    }
    return best ? { product: best } : { error: "อ่านหน้าสินค้าไม่ได้ (Shopee อาจให้ล็อกอินหรือยืนยันตัวตน) ลองเปิดหน้าสินค้าเองแล้วกด ➕ ในแผง" };
  } finally {
    chrome.tabs.remove(tab.id).catch(() => {});
  }
}

// ---------- Scan a listing page for many products (hot products) ----------
async function scanActiveTab(scrolls) {
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (!tab || !/^https?:/.test(tab.url || "")) return { error: "เปิดหน้ารายการสินค้า (ค้นหา / หมวด / ร้านค้า) ในแท็บนี้ก่อน" };
  if (/^https:\/\/affiliate\.shopee\.co\.th\//.test(tab.url)) {
    // Affiliate portal: read the product cards on the current page (commission %, price, sold)
    return runAffSearch(tab.id, null, 1, false);
  }
  try {
    const [res] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: scanListingInPage, args: [scrolls || 0] });
    const items = res?.result || [];
    if (!items.length) return { error: "ไม่เจอสินค้าในหน้านี้ ลองเปิดหน้าค้นหาหรือหน้าหมวดหมู่ แล้วเลื่อนลงให้รูปโหลดก่อน" };
    return { items };
  } catch (e) {
    return { error: "อ่านหน้านี้ไม่ได้: " + (e.message || e) };
  }
}

// ---------- Search inside affiliate.shopee.co.th/offer/product_offer (no API needed) ----------
const OFFER_URL = "https://affiliate.shopee.co.th/offer/product_offer";
async function runAffSearch(tabId, keyword, pages, getLinks) {
  try {
    const [res] = await chrome.scripting.executeScript({
      target: { tabId }, world: "MAIN", func: affSearchInPage, args: [keyword, pages || 1, !!getLinks]
    });
    const r = res?.result || { error: "ไม่ได้ผลลัพธ์" };
    if (r.items && !r.items.length) return { error: "ไม่เจอสินค้า ลองคำค้นอื่น" };
    return r;
  } catch (e) {
    return { error: "อ่านหน้า Shopee Affiliate ไม่ได้: " + (e.message || e) };
  }
}
async function affSearch(keyword, pages, getLinks) {
  let [tab] = await chrome.tabs.query({ url: "https://affiliate.shopee.co.th/offer/product_offer*" });
  if (tab) {
    await chrome.tabs.update(tab.id, { active: true });
    await chrome.windows.update(tab.windowId, { focused: true }).catch(() => {});
  } else {
    tab = await chrome.tabs.create({ url: OFFER_URL, active: true });
    await waitForTabLoad(tab.id, 30000);
    await new Promise(r => setTimeout(r, 2500));
    const t = await chrome.tabs.get(tab.id);
    if (!/affiliate\.shopee\.co\.th\/offer/.test(t.url || "")) return { error: "ต้องล็อกอิน Shopee Affiliate ในแท็บที่เปิดขึ้นมาก่อน แล้วกดค้นหาใหม่" };
  }
  return runAffSearch(tab.id, keyword, pages, getLinks);
}

// ---------- Shopee Affiliate link ----------
function waitForTabLoad(tabId, timeout = 45000) {
  return new Promise(resolve => {
    const done = () => { clearTimeout(t); chrome.tabs.onUpdated.removeListener(fn); resolve(); };
    const fn = (id, info) => { if (id === tabId && info.status === "complete") done(); };
    const t = setTimeout(done, timeout);
    chrome.tabs.onUpdated.addListener(fn);
  });
}
function cleanShopeeUrl(url) {
  const m = /-i\.(\d+)\.(\d+)/.exec(url) || /\/product\/(\d+)\/(\d+)/.exec(url);
  return m ? `https://shopee.co.th/product/${m[1]}/${m[2]}` : url.split("?")[0];
}
async function makeAffiliateLink(url, subId) {
  const clean = cleanShopeeUrl(url);
  const { affCache = {} } = await chrome.storage.local.get("affCache");
  if (!subId && affCache[clean]) return { link: affCache[clean], cached: true };
  const tab = await chrome.tabs.create({ url: "https://affiliate.shopee.co.th/offer/custom_link", active: false });
  try {
    await waitForTabLoad(tab.id, 30000);
    const [res] = await chrome.scripting.executeScript({
      target: { tabId: tab.id }, func: affiliateLinkInPage, args: [clean, subId || ""]
    });
    const r = res?.result || { error: "ไม่ได้ผลลัพธ์" };
    if (r.error === "login") r.error = "ต้องล็อกอิน Shopee Affiliate ใน Chrome ก่อน (affiliate.shopee.co.th)";
    if (r.link) {
      affCache[clean] = r.link;
      const keys = Object.keys(affCache);
      if (keys.length > 500) keys.slice(0, keys.length - 500).forEach(k => delete affCache[k]);
      await chrome.storage.local.set({ affCache });
    }
    return r;
  } finally {
    chrome.tabs.remove(tab.id).catch(() => {});
  }
}

// ---------- Messages from the side panel ----------
chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  (async () => {
    switch (msg.cmd) {
      case "grab": return grabActiveTab();
      case "grabUrl": return grabUrl(msg.url);
      case "postClip": return postClip(msg.id, msg.platform);
      case "fbResult": {
        if (msg.addProduct && !msg.product && msg.error)
          chrome.notifications.create({ type: "basic", iconUrl: "icon128.png", priority: 2, requireInteraction: true,
            title: "⚠️ Reels: ยังไม่ได้ใส่ลิงก์สินค้า", message: msg.error + "\nดูวิธีทำต่อในกล่องมุมขวาบนของหน้า Facebook" });
        return { ok: true };
      }
      case "openClip": return chrome.tabs.create({ url: "clip.html" + (msg.ids?.length ? "?ids=" + msg.ids.join(",") : "") }).then(() => ({ ok: true }));
      case "scan": return scanActiveTab(msg.scrolls);
      case "offers": return searchOffers(msg.keyword, msg.sort, msg.page);
      case "affSearch": return affSearch(msg.keyword, msg.pages, msg.getLinks);
      case "aff": return makeAffiliateLink(msg.url, msg.subId);
      case "write": return writeCaptions(msg.product, msg.opts);
      case "template": return { text: templateCaption(msg.product, msg.platform, msg.link) };
      case "checkUpdate": return checkUpdate(true);
      case "updateNow": return updateNow();
      case "queueChanged": {
        const { queue = [] } = await chrome.storage.local.get("queue");
        updateBadge(queue);
        return { ok: true };
      }
      case "openUpload": {
        const url = PLATFORMS[msg.platform]?.upload;
        if (url) await chrome.tabs.create({ url });
        return { ok: !!url };
      }
    }
    return { error: "unknown cmd" };
  })().then(reply, e => reply({ error: String(e?.message || e) }));
  return true;
});
