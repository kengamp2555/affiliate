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
  let changed = false, startedSp = false;
  for (const q of queue) {
    if (q.status === "wait" && q.at <= now) {
      q.status = "due";
      changed = true;
      if (q.clipId && (q.platform === "shopeeip" || q.platform === "both")) {   // fully automatic through the iPhone, within limits
        const { settings = {}, spLog = [], spStatus } = await chrome.storage.local.get(["settings", "spLog", "spStatus"]);
        const busy = spStatus?.state === "running" && Date.now() - spStatus.at < 10 * 60e3;
        const later = busy || startedSp ? Date.now() + (3 + Math.random() * 4) * 60e3 : spNextSlot(settings, spLog);
        if (later) { q.status = "wait"; q.at = later; continue; }
        startedSp = true;
        if (q.platform === "both") {   // Shopee (iPhone) first, then Facebook Reels — same clip, same slot
          const notes = [];
          try { await postClip(q.clipId, "shopeeip"); notes.push("Shopee: ส่งงานให้ iPhone แล้ว"); }
          catch (e) { notes.push("Shopee ไม่สำเร็จ: " + (e.message || e)); }
          try { await postClip(q.clipId, "fbreels", { background: true }); notes.push("Facebook: โพสต์ในแท็บเบื้องหลังแล้ว"); q.status = "done"; }
          catch (e) { notes.push("Facebook ไม่สำเร็จ: " + (e.message || e)); }
          q.note = notes.join(" • ");
          if (q.status === "done") {   // Facebook went out: never leave it "due" (a click would post FB twice)
            if (/ไม่สำเร็จ/.test(q.note)) chrome.notifications.create("info:" + q.id, { type: "basic", iconUrl: "icon128.png",
              title: "📱 Shopee Video ไม่สำเร็จ (Facebook โพสต์แล้ว)", message: (q.title || "").slice(0, 80) + "\n" + q.note, priority: 2 });
            continue;
          }
          q.status = "due"; q.platform = "fbreels";   // Facebook failed: the reminder below opens Facebook only
        } else {
          try { await postClip(q.clipId, "shopeeip"); q.status = "done"; q.note = "ส่งงานให้ iPhone แล้ว"; continue; }
          catch (e) { q.note = "ไม่สำเร็จ: " + (e.message || e); }
        }
      }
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
  if (id.startsWith("fbtab:")) {
    const t = await chrome.tabs.get(+id.slice(6)).catch(() => null);
    if (t) { await chrome.tabs.update(t.id, { active: true }); await chrome.windows.update(t.windowId, { focused: true }).catch(() => {}); }
    return;
  }
  if (id.startsWith("q:")) {
    const { queue = [] } = await chrome.storage.local.get("queue");
    const q = queue.find(x => x.id === id.slice(2));
    if (q?.clipId) return postClip(q.clipId, q.platform === "both" ? "fbreels" : q.platform).catch(e => chrome.notifications.create({ type: "basic", iconUrl: "icon128.png", title: "โพสต์คลิปไม่สำเร็จ", message: String(e.message || e) }));
    const url = q && PLATFORMS[q.platform]?.upload;
    if (url) chrome.tabs.create({ url });
  }
});

// ---------- 📤 Post a finished clip (stored in IndexedDB by the clip page) ----------
async function postClip(id, platform, how = {}) {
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
  let r;
  if (platform === "telegram") { await tgSendClip(c); r = { ok: true }; }
  else if (platform === "fbreels") r = await postFacebook(c, how);
  else if (platform === "shopeeip") r = await postShopeeIphone(c);
  else throw new Error("ไม่รู้จักแพลตฟอร์ม " + platform);
  await markPosted(c.productId, platform);
  return r;
}
// remember where a product's clip was sent (side panel shows "โพสต์แล้ว: 📘 FB, 📱 Shopee")
async function markPosted(productId, platform) {
  const { products = [] } = await chrome.storage.local.get("products");   // re-read: posting took a while
  const p = products.find(x => x.id === productId);
  if (!p) return;
  p.posted = { ...(p.posted || {}), [platform]: Date.now() };
  await chrome.storage.local.set({ products });
}

// ---------- 📱 Shopee Video through the iPhone plugged into this Mac ----------
// The clip is written to Downloads/AutoPostClips/iphone/, then the Native Messaging host (tools/host.sh)
// starts iphone/post-shopee.mjs (WebDriverAgent drives the Shopee app). Progress is polled into storage spStatus.
const HOST = "com.kengamp.autopost";
const spToday = (log) => log.filter(t => new Date(t).toDateString() === new Date().toDateString()).length;
function shopeeCaption(c) {
  const all = (c.caption || "").replace(/\s+/g, " ").trim();
  if (all.length <= 150) return all;
  const tags = (all.match(/#[^\s#]+/g) || []).join(" ");
  const text = all.replace(/#[^\s#]+/g, "").replace(/\s+/g, " ").trim();
  const keepTags = tags.length > 60 ? tags.slice(0, tags.lastIndexOf(" ", 60) > 0 ? tags.lastIndexOf(" ", 60) : 60) : tags;
  const room = 148 - keepTags.length;
  return ((text.length > room ? text.slice(0, room - 1).replace(/\s\S*$/, "") + "…" : text) + " " + keepTags).trim().slice(0, 150);
}
async function clipToDisk(c) {
  const mime = (c.mime || c.blob.type || "video/mp4").split(";")[0];
  const buf = new Uint8Array(await c.blob.arrayBuffer());
  let bin = "";
  for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
  const id = await chrome.downloads.download({ url: `data:${mime};base64,${btoa(bin)}`, saveAs: false, conflictAction: "overwrite",
    filename: `AutoPostClips/iphone/${c.id}.${/mp4/.test(mime) ? "mp4" : "webm"}` });
  for (let i = 0; i < 120; i++) {
    const [d] = await chrome.downloads.search({ id });
    if (d?.state === "complete") { chrome.downloads.erase({ id }).catch(() => {}); return d.filename; }
    if (d?.state === "interrupted") throw new Error("เขียนไฟล์คลิปไม่ได้: " + d.error);
    await new Promise(r => setTimeout(r, 500));
  }
  throw new Error("เขียนไฟล์คลิปไม่ทัน");
}
async function postShopeeIphone(c) {
  const { settings = {}, spLog = [], spStatus } = await chrome.storage.local.get(["settings", "spLog", "spStatus"]);
  if (spStatus?.state === "running" && Date.now() - spStatus.at < 10 * 60e3) {
    // the stored status can be stale (the watcher stops when Chrome restarts the extension) → ask the Mac
    const st = await chrome.runtime.sendNativeMessage(HOST, { cmd: "shopeeStatus" }).catch(() => null);
    if (!st || st.state === "running") throw new Error("iPhone กำลังโพสต์คลิปอื่นอยู่ รอให้เสร็จก่อน");
    await chrome.storage.local.set({ spStatus: { ...st, title: spStatus.title } });
  }
  const max = +settings.spMaxDay || 5;
  if (spToday(spLog) >= max) throw new Error(`วันนี้โพสต์ Shopee Video ไปแล้ว ${spToday(spLog)} คลิป (ตั้งไว้สูงสุด ${max}/วัน เพื่อไม่ให้ Shopee มองว่าเป็นบอท — เพิ่มได้ที่ช่อง "Shopee สูงสุด/วัน" ในหน้าสร้างคลิป)`);
  const file = await clipToDisk(c);
  const jobId = c.id + "-" + Date.now().toString(36);
  let r;
  try {
    r = await chrome.runtime.sendNativeMessage(HOST, { cmd: "shopeeVideo", id: jobId, file, link: c.link || "",
      caption: shopeeCaption(c), auto: !!settings.spAutoPost, aiLabel: settings.spAiLabel !== false });
  } catch (e) {
    throw new Error("ติดต่อตัวช่วยบน Mac ไม่ได้ (ใช้ได้เฉพาะ Mac ที่ติดตั้งด้วย mac-install.sh): " + (e.message || e));
  }
  if (!r?.ok) throw new Error(r?.error || "ตัวช่วยบน Mac ไม่รับงาน");
  await chrome.storage.local.set({ spStatus: { jobId, state: "running", msg: "เริ่มงาน…", at: Date.now(), title: c.title } });
  watchShopeeJob(jobId, c.title);        // not awaited: takes 1–3 minutes
  return { ok: true, started: true };
}
async function watchShopeeJob(jobId, title) {
  const end = Date.now() + 12 * 60e3;
  let last = "";
  while (Date.now() < end) {
    await new Promise(r => setTimeout(r, 4000));
    const st = await chrome.runtime.sendNativeMessage(HOST, { cmd: "shopeeStatus" }).catch(() => null);
    if (!st || st.jobId !== jobId) continue;
    if (st.msg !== last) { last = st.msg; await chrome.storage.local.set({ spStatus: { ...st, title } }); }
    if (st.state === "running") continue;
    if (st.state === "posted" || st.state === "ready") {
      const { spLog = [] } = await chrome.storage.local.get("spLog");
      spLog.push(Date.now());
      await chrome.storage.local.set({ spLog: spLog.slice(-200) });
    }
    chrome.notifications.create("sp:" + jobId, { type: "basic", iconUrl: "icon128.png", priority: 2, requireInteraction: st.state !== "posted",
      title: st.state === "posted" ? "✅ โพสต์ Shopee Video แล้ว" : st.state === "ready" ? "📱 Shopee Video พร้อมโพสต์บน iPhone" : "⚠️ Shopee Video (iPhone) ไม่สำเร็จ",
      message: ((title || "").slice(0, 60) + "\n" + st.msg + (st.product ? "\n🛒 " + st.product.slice(0, 50) : "")).trim() });
    return st;
  }
  await chrome.storage.local.set({ spStatus: { jobId, state: "error", msg: "ไม่มีคำตอบจาก iPhone เกิน 12 นาที", at: Date.now(), title } });
}
// "8-22" → is now inside the posting hours? / next allowed time
function spHoursRange(s) { const m = String(s || "8-22").match(/(\d{1,2})\D+(\d{1,2})/); return m ? [+m[1], +m[2]] : [8, 22]; }
function spNextSlot(settings, spLog) {
  const [from, to] = spHoursRange(settings.spHours);
  const d = new Date(), h = d.getHours();
  const full = spToday(spLog) >= (+settings.spMaxDay || 5);
  if (!full && h >= from && h < to) return 0;
  const next = new Date(d);
  if (full || h >= to) next.setDate(next.getDate() + 1);
  next.setHours(from, 5 + Math.floor(Math.random() * 40), 0, 0);   // a random minute after opening time
  return next.getTime();
}
// how.background (queue posts): open the tab behind the one the owner is using, and keep Chrome from discarding it
// Runs in the page's MAIN world of a background Facebook tab: hidden tabs get no animation frames, and Facebook
// waits on them (and on visibility) before it draws pop-ups → report "visible" and drive animation frames by timers.
function fbVisibleShimInPage() {
  if (window.__apVis) return;
  window.__apVis = true;
  const realHidden = Object.getOwnPropertyDescriptor(Document.prototype, "hidden")?.get;
  const isHidden = () => { try { return realHidden ? realHidden.call(document) : false; } catch (e) { return false; } };
  try {
    Object.defineProperty(Document.prototype, "hidden", { get: () => false, configurable: true });
    Object.defineProperty(Document.prototype, "visibilityState", { get: () => "visible", configurable: true });
    Document.prototype.hasFocus = () => true;
  } catch (e) {}
  const raf = window.requestAnimationFrame.bind(window), caf = window.cancelAnimationFrame.bind(window);
  const timers = new Map();
  let n = 0;
  window.requestAnimationFrame = (cb) => {
    if (!isHidden()) return raf(cb);
    const id = -(++n);
    timers.set(id, setTimeout(() => { timers.delete(id); cb(performance.now()); }, 16));
    return id;
  };
  window.cancelAnimationFrame = (id) => { if (timers.has(id)) { clearTimeout(timers.get(id)); timers.delete(id); } else caf(id); };
}
async function postFacebook(c, how = {}) {
  const tab = await chrome.tabs.create({ url: "https://www.facebook.com/reels/create", active: !how.background });
  if (how.background) chrome.tabs.update(tab.id, { autoDiscardable: false }).catch(() => {});
  await new Promise((resolve) => {
    const done = (id, info) => { if (id === tab.id && info.status === "complete") { chrome.tabs.onUpdated.removeListener(done); resolve(); } };
    chrome.tabs.onUpdated.addListener(done);
    setTimeout(resolve, 30000);
  });
  if (how.background) await chrome.scripting.executeScript({ target: { tabId: tab.id }, world: "MAIN", func: fbVisibleShimInPage }).catch(() => {});
  const buf = new Uint8Array(await c.blob.arrayBuffer());
  let bin = "";
  for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
  const mime = c.mime || c.blob.type || "video/mp4";
  const name = `clip-${c.productId || c.id}.${/mp4/.test(mime) ? "mp4" : "webm"}`;
  // not awaited: the page script keeps waiting for the description box while the owner clicks "ถัดไป"
  const { settings = {} } = await chrome.storage.local.get("settings");
  const addProduct = settings.fbAddProduct !== false;
  const opts = {
    link: c.link || "", addProduct, autoPost: !!settings.fbAutoPost, aiLabel: settings.fbAiLabel !== false, background: !!how.background,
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
      // a read with the complete price/options box beats one with more photos (the page renders late)
      if (p?.ok && (!best || (p.infoOk && !best.infoOk) || (p.infoOk === best.infoOk && p.images.length > best.images.length))) best = p;
      if (best?.infoOk && best.images.length >= 5) break;
    }
    if (best?.infoOk && best.variants?.length > 1) {
      // the shown price belongs to the selected option: click every option and keep the cheapest / dearest
      const [pr] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: probeVariantPricesInPage }).catch(() => [{}]);
      const v = pr?.result;
      const codes = new Set((best.promo?.codes || []).map(c => (c.match(/[฿]\s?([\d,]+)/) || [])[1]?.replace(/,/g, "")).filter(Boolean));
      if (v?.lo > 0 && !codes.has(String(v.lo))) {
        best.price = String(v.lo); best.priceMax = v.hi > v.lo ? String(v.hi) : ""; best.priceProbed = v.n; best.priceSuspect = false;
      }
    }
    return best ? { product: best } : { error: "อ่านหน้าสินค้าไม่ได้ (Shopee อาจให้ล็อกอินหรือยืนยันตัวตน) ลองเปิดหน้าสินค้าเองในแท็บใหม่ แล้วกด 🔄 อีกครั้ง" };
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
async function runAffSearch(tabId, keyword, pages, getLinks, onlyChecked) {
  try {
    const [res] = await chrome.scripting.executeScript({
      target: { tabId }, world: "MAIN", func: affSearchInPage, args: [keyword, pages ?? 1, !!getLinks, onlyChecked === "marked" ? "marked" : !!onlyChecked]
    });
    const r = res?.result || { error: "ไม่ได้ผลลัพธ์" };
    if (r.items && !r.items.length && !r.stopped && !r.searched && onlyChecked !== "marked") return { error: "ไม่เจอสินค้า ลองคำค้นอื่น" };
    return r;
  } catch (e) {
    return { error: "อ่านหน้า Shopee Affiliate ไม่ได้: " + (e.message || e) };
  }
}
// ⏹ stop a running portal search: the page script checks window.__apStop between cards and pages
async function affStop() {
  const tabs = await chrome.tabs.query({ url: "https://affiliate.shopee.co.th/*" });
  for (const t of tabs) await chrome.scripting.executeScript({ target: { tabId: t.id }, world: "MAIN", func: () => { window.__apStop = true; } }).catch(() => {});
  return { ok: true };
}
// ✅ read only the products the owner ticked on the open "ข้อเสนอ ผลิตภัณฑ์" page (with their links)
async function affPicked() {
  const [active] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  const tab = /^https:\/\/affiliate\.shopee\.co\.th\/offer/.test(active?.url || "") ? active
    : (await chrome.tabs.query({ url: "https://affiliate.shopee.co.th/offer/*" }))[0];
  if (!tab) return { error: "เปิดหน้า affiliate.shopee.co.th → ข้อเสนอ ผลิตภัณฑ์ แล้วติ๊กสินค้าที่ต้องการก่อน" };
  return runAffSearch(tab.id, null, 1, true, true);
}
// ➕ เข้าคลัง on a portal card (aff-cards.js): read the marked card(s) with their link and add them to the product list.
// One at a time (each run opens the "เอา ลิงก์" pop-up).
let affAddChain = Promise.resolve();
function affAddCard(tabId) {
  const run = affAddChain.then(async () => {
    const r = await runAffSearch(tabId, null, 1, true, "marked");
    if (r.error && !r.items) return r;
    const items = r.items || [];
    if (!items.length) return { ok: true, added: 0 };
    const { products = [] } = await chrome.storage.local.get("products");
    const nt = (t) => String(t || "").replace(/\s+/g, " ").trim().toLowerCase();
    const add = items.filter(i => !products.some(p => p.url.split("?")[0] === i.url.split("?")[0] || nt(p.title) === nt(i.title)));
    const now = Date.now();
    add.forEach((i, n) => products.unshift({ id: now.toString(36) + Math.random().toString(36).slice(2, 6), desc: "", link: "", captions: {}, ...i, addedAt: now + n }));
    if (add.length) await chrome.storage.local.set({ products });
    return { ok: true, added: add.length, dup: !add.length, noLink: add.length && !add[0].link, title: items[0].title };
  });
  affAddChain = run.catch(() => {});
  return run;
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

// ---------- 🧑 Google Flow presenter clips ----------
// The clip page sends {pid, title, prompt, images, mode, model, autoGenerate, closeAfter}; photos are fetched here
// (host permissions), the job goes to storage.local apFlowJob and flow-auto.js (content script on Flow) runs it,
// then reports {cmd:"flowVideo", jobId, url|dataUrl|error}. The video is stored with the product (IndexedDB
// "autopost-flow") and the clip page gets {cmd:"flowReady", jobId, pid, error?}.
async function toDataUrl(blob) {
  const buf = new Uint8Array(await blob.arrayBuffer());
  let bin = "";
  for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return `data:${blob.type || "image/jpeg"};base64,${btoa(bin)}`;
}
async function flowSend(msg, sender) {
  const id = "j" + Date.now().toString(36), images = [];
  for (let i = 0; i < msg.images.length; i++) {
    try {
      const r = await fetch(msg.images[i]);
      if (!r.ok) continue;
      const b = await r.blob();
      if (!/^image\//.test(b.type)) continue;
      const ext = /png/.test(b.type) ? "png" : /webp/.test(b.type) ? "webp" : "jpg";
      images.push({ name: `autopost_${id}_${i + 1}.${ext}`, type: b.type, dataUrl: await toDataUrl(b) });
    } catch (e) { /* skip this photo */ }
  }
  if (!images.length && !msg.noImages) return { error: "โหลดรูปสินค้าไม่ได้ — กด 📥 ดึงรูปจากหน้าสินค้าก่อน" };
  const job = { id, at: Date.now(), pid: msg.pid, who: msg.who || "", title: msg.title || "", prompt: msg.prompt, images, mode: msg.mode || "ingredients",
    model: msg.model || "veo-lite", autoGenerate: msg.autoGenerate !== false, kq: msg.kq || "480-3" };
  // svc "kling": Kling AI image-to-video (kling-auto.js) — used when Flow is out of credits; first frame = 1 photo
  const kling = msg.svc === "kling";
  if (kling) job.images = job.images.slice(0, 1);
  const tab = await chrome.tabs.create({ url: kling ? "https://kling.ai/app/creations/grid?project=last-used" : "https://flow.google.com/", active: true });
  await chrome.storage.local.set({ [kling ? "apKlingJob" : "apFlowJob"]: job, apFlowLast: { id, svc: kling ? "kling" : "flow", pid: msg.pid, who: msg.who || "", title: msg.title || "", at: Date.now() } });
  const { flowJobs = {} } = await chrome.storage.session.get("flowJobs");
  flowJobs[id] = { pid: msg.pid, who: msg.who || "", title: msg.title || "", tabId: tab.id, clipTab: sender.tab?.id, closeAfter: !!msg.closeAfter };
  await chrome.storage.session.set({ flowJobs });
  return { ok: true, jobId: id };
}
// Flow's video link (flow.google.com/asb/…) redirects to storage the extension cannot always fetch ("Failed to fetch")
// → try fetch with / without cookies, then let Chrome download it (cookies, no CORS) into Downloads/AutoPostClips/flow
// and read the file back through the Mac helper (host.sh readChunk, ≤576 KB a message).
async function fetchFlowVideo(msg) {
  const errs = [];
  const ok = (b) => { if (b.size < 10000) throw new Error("ไฟล์เล็กผิดปกติ " + b.size + " B"); return b; };
  if (msg.dataUrl) try { return ok(await (await fetch(msg.dataUrl)).blob()); } catch (e) { errs.push("data: " + e.message); }
  if (msg.pageErr) errs.push("หน้าเว็บ: " + msg.pageErr);
  for (const credentials of ["include", "omit"]) {
    try {
      const r = await fetch(msg.url, { credentials });
      if (!r.ok) throw new Error("HTTP " + r.status);
      return ok(await r.blob());
    } catch (e) { errs.push(credentials + ": " + e.message); }
  }
  try { return ok(await flowViaDownload(msg.url)); } catch (e) { errs.push("ดาวน์โหลด: " + e.message); }
  throw new Error(errs.join(" · "));
}
async function flowViaDownload(url) {
  const id = await chrome.downloads.download({ url, filename: `AutoPostClips/flow/flow-${Date.now()}.mp4`, conflictAction: "uniquify", saveAs: false });
  let it;
  for (let t = 0; t < 180; t++) {
    [it] = await chrome.downloads.search({ id });
    if (!it || it.state !== "in_progress") break;
    await new Promise(r => setTimeout(r, 1000));
  }
  if (!it || it.state !== "complete") throw new Error("Chrome โหลดไฟล์ไม่สำเร็จ" + (it?.error ? " (" + it.error + ")" : ""));
  const parts = [];
  let size = Infinity;
  for (let off = 0; off < size; off += 589824) {
    const r = await chrome.runtime.sendNativeMessage(HOST, { cmd: "readChunk", path: it.filename, offset: off, len: 589824 });
    if (!r?.ok) throw new Error("ตัวช่วยบน Mac อ่านไฟล์ไม่ได้: " + (r?.error || "ไม่ตอบ") + " — ไฟล์อยู่ที่ " + it.filename);
    size = r.size;
    const bin = atob(r.b64 || "");
    if (!bin.length) break;
    const u = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
    parts.push(u);
  }
  return new Blob(parts, { type: "video/mp4" });
}
async function flowVideo(msg, sender) {
  const { flowJobs = {}, } = await chrome.storage.session.get("flowJobs");
  let j = flowJobs[msg.jobId];
  if (!j) { const { apFlowLast } = await chrome.storage.local.get("apFlowLast"); if (apFlowLast?.id === msg.jobId) j = { pid: apFlowLast.pid, who: apFlowLast.who || "", title: apFlowLast.title }; }
  if (!j) return { error: "ไม่รู้ว่าวิดีโอนี้เป็นของสินค้าไหน — ส่งงานจากหน้าทำคลิปใหม่" };
  const tell = (extra) => chrome.runtime.sendMessage({ cmd: "flowReady", jobId: msg.jobId, pid: j.pid, ...extra }).catch(() => {});
  if (msg.error) {
    tell({ error: msg.error });
    if (!/\[credits\]/.test(msg.error))   // out of credits → the clip page moves on to Kling by itself
      chrome.notifications.create({ type: "basic", iconUrl: "icon128.png", title: "🧑 ทำคลิปคนไม่สำเร็จ", message: `${j.title.slice(0, 40)}\n${msg.error}` });
    return { ok: true };
  }
  try {
    let blob = await fetchFlowVideo(msg);
    if (!/^video\//.test(blob.type)) blob = new Blob([blob], { type: "video/mp4" });
    await flowPut({ id: "f" + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), pid: j.pid, who: j.who || "", name: `Flow ${new Date().toLocaleString("th-TH").slice(0, 16)}`, blob, on: true, at: Date.now() });
  } catch (e) { tell({ error: "ดึงวิดีโอจาก Flow ไม่ได้: " + e.message }); return { error: e.message }; }
  tell({});
  delete flowJobs[msg.jobId];
  await chrome.storage.session.set({ flowJobs });
  if (j.closeAfter && sender.tab?.id) chrome.tabs.remove(sender.tab.id).catch(() => {});
  if (j.clipTab) chrome.tabs.update(j.clipTab, { active: true }).catch(() => {});
  else chrome.notifications.create({ type: "basic", iconUrl: "icon128.png", title: "🧑 ได้คลิปคนจาก Flow แล้ว", message: j.title.slice(0, 60) });
  return { ok: true };
}

// ---------- Messages from the side panel ----------
chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  (async () => {
    switch (msg.cmd) {
      case "grab": return grabActiveTab();
      case "grabUrl": return grabUrl(msg.url);
      case "postClip": return postClip(msg.id, msg.platform);
      case "fbNeedFocus": {        // background Facebook tab is stuck until shown → a notification that brings it up
        const tid = sender.tab?.id;
        if (tid) chrome.notifications.create("fbtab:" + tid, { type: "basic", iconUrl: "icon128.png", priority: 2, requireInteraction: true,
          title: "📘 Facebook Reels รอคุณเปิดแท็บ", message: "กดตรงนี้เพื่อเปิดแท็บ Facebook แป๊บเดียว แล้วระบบจะใส่ลิงก์สินค้าและโพสต์ต่อเอง" });
        return { ok: true };
      }
      case "fbFront": {            // background Facebook tab needs to be shown for a step → remember the owner's tab, show FB
        const t = sender.tab;
        if (!t?.id) return { ok: false };
        const [cur] = await chrome.tabs.query({ active: true, windowId: t.windowId });
        const { fbPrev = {} } = await chrome.storage.session.get("fbPrev");
        if (cur && cur.id !== t.id && !fbPrev[t.id]) fbPrev[t.id] = cur.id;
        await chrome.storage.session.set({ fbPrev });
        await chrome.tabs.update(t.id, { active: true }).catch(() => {});
        await chrome.windows.update(t.windowId, { focused: true }).catch(() => {});   // a covered window counts as hidden too
        return { ok: true };
      }
      case "fbBack": {             // done → back to the tab the owner was on, if they did not move on by themselves
        const t = sender.tab;
        const { fbPrev = {} } = await chrome.storage.session.get("fbPrev");
        const prev = t?.id && fbPrev[t.id];
        if (!prev) return { ok: true };
        delete fbPrev[t.id];
        await chrome.storage.session.set({ fbPrev });
        const [cur] = await chrome.tabs.query({ active: true, windowId: t.windowId });
        if (cur?.id === t.id) await chrome.tabs.update(prev, { active: true }).catch(() => {});
        return { ok: true };
      }
      case "fbResult": {
        if (msg.addProduct && !msg.product && msg.error)
          chrome.notifications.create({ type: "basic", iconUrl: "icon128.png", priority: 2, requireInteraction: true,
            title: "⚠️ Reels: ยังไม่ได้ใส่ลิงก์สินค้า", message: msg.error + "\nดูวิธีทำต่อในกล่องมุมขวาบนของหน้า Facebook" });
        return { ok: true };
      }
      case "flowSend": return flowSend(msg, sender);
      case "flowVideo": return flowVideo(msg, sender);
      case "flowDebug": {
        const name = `AutoPostClips/flow-debug/${new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19)}-${String(msg.tag || "x").replace(/\W/g, "")}.json`;
        await chrome.downloads.download({ url: "data:application/json;charset=utf-8," + encodeURIComponent(msg.json), filename: name, conflictAction: "uniquify" });
        return { ok: true, name };
      }
      case "openClip": {
        // bring back a clip tab already showing the same product(s) instead of opening another one
        const url = "clip.html" + (msg.ids?.length ? "?ids=" + msg.ids.join(",") : "");
        const same = (await chrome.tabs.query({ url: chrome.runtime.getURL("clip.html") + "*" })).find(t => t.url === chrome.runtime.getURL(url));
        if (same) {
          await chrome.tabs.update(same.id, { active: true });
          await chrome.windows.update(same.windowId, { focused: true }).catch(() => {});
        } else await chrome.tabs.create({ url });
        return { ok: true };
      }
      case "scan": return scanActiveTab(msg.scrolls);
      case "offers": return searchOffers(msg.keyword, msg.sort, msg.page);
      case "affSearch": return affSearch(msg.keyword, msg.pages, msg.getLinks);
      case "affPicked": return affPicked();
      case "affAddCard": return sender.tab ? affAddCard(sender.tab.id) : { error: "no tab" };
      case "affStop": return affStop();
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
