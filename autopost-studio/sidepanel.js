const $ = (id) => document.getElementById(id);
const send = (msg) => chrome.runtime.sendMessage(msg);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const fmtTime = (ms) => new Date(ms).toLocaleString("th-TH", { hour12: false, day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
const localInput = (ms) => new Date(ms - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16);
function msg(el, text, kind) { el.textContent = text || ""; el.className = "msg" + (kind ? " " + kind : ""); }
async function copy(text, btn) {
  await navigator.clipboard.writeText(text);
  if (btn) { const t = btn.textContent; btn.textContent = "✓ คัดลอกแล้ว"; setTimeout(() => (btn.textContent = t), 1200); }
}

const DEFAULTS = { geminiKey: "", geminiModel: DEFAULT_MODEL, subId: "", platforms: ["tiktok", "shopee", "facebook"] };
let settings = { ...DEFAULTS };
let products = [];
let queue = [];
let current = null;   // product being written
let captions = {};    // platform -> text (current product)

async function load() {
  const s = await chrome.storage.local.get(["settings", "products", "queue", "currentId"]);
  settings = { ...DEFAULTS, ...(s.settings || {}) };
  if (RETIRED_MODELS.includes(settings.geminiModel)) settings.geminiModel = DEFAULT_MODEL;
  products = s.products || [];
  queue = s.queue || [];
  current = products.find(p => p.id === s.currentId) || null;
}
// Tell the background not to auto-reload while a long job runs
const busy = (on) => chrome.storage.session.set({ busyUntil: on ? Date.now() + 30 * 60e3 : 0 });
const saveProducts = () => chrome.storage.local.set({ products });
const saveQueue = async () => { await chrome.storage.local.set({ queue }); send({ cmd: "queueChanged" }); };

// ---------- Tabs ----------
function showTab(name) {
  document.querySelectorAll("nav button").forEach(b => b.classList.toggle("on", b.dataset.tab === name));
  document.querySelectorAll("section").forEach(s => (s.hidden = s.id !== "tab-" + name));
  if (name === "queue") renderQueue();
  if (name === "write") renderWrite();
}
document.querySelectorAll("nav button").forEach(b => b.addEventListener("click", () => showTab(b.dataset.tab)));

// ---------- Version / update ----------
(function initUpdate() {
  const VER = chrome.runtime.getManifest().version;
  $("hdrVer").textContent = "v" + VER;
  $("uMine").textContent = VER;
  const isNewer = (a, b) => {
    const x = String(a).split(".").map(Number), y = String(b).split(".").map(Number);
    for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
    return false;
  };
  const show = (upd) => {
    if (upd && !isNewer(upd.version, VER)) upd = null;
    $("updateBanner").hidden = !upd;
    if (!upd) return;
    $("uLatest").textContent = upd.version;
    $("uNotes").textContent = upd.notes || "";
    $("uDownload").href = upd.zip;
  };
  chrome.storage.local.get("update").then(({ update }) => show(update));
  $("uCheck").addEventListener("click", async () => {
    $("uCheck").disabled = true;
    $("uStatus").textContent = "กำลังเช็กและอัปเดต…";
    const u = await send({ cmd: "updateNow" });
    if (u.reloading) { $("uStatus").textContent = `⬇️ ได้ v${u.version} แล้ว กำลังรีโหลด…`; return; }
    const upd = await send({ cmd: "checkUpdate" });
    $("uCheck").disabled = false;
    show(upd);
    $("uStatus").textContent = u.host
      ? `ใช้เวอร์ชันล่าสุดอยู่แล้ว ✓ (v${VER})`
      : upd ? `🔔 มีเวอร์ชันใหม่ ${upd.version} • ติดตั้งตัวอัปเดตบน Mac (คำสั่งใน README) เพื่อให้ 🔄 อัปเดตให้ทันที`
            : `ใช้เวอร์ชันล่าสุดอยู่แล้ว ✓ (v${VER})`;
  });
})();

// ---------- 📦 Products ----------
const picked = new Set();   // product ids ticked for batch work
const fmtSold = (n) => !n ? "" : n >= 1e6 ? (n / 1e6).toFixed(1).replace(/\.0$/, "") + "ล้าน" : n >= 1e3 ? (n / 1e3).toFixed(1).replace(/\.0$/, "") + "พัน" : String(n);
function visibleProducts() {
  const q = $("pSearch").value.trim().toLowerCase();
  let list = products.filter(p => !q || p.title.toLowerCase().includes(q));
  const sort = $("pSort").value;
  if (sort === "sold") list = [...list].sort((x, y) => (y.sold || 0) - (x.sold || 0));
  if (sort === "comm") list = [...list].sort((x, y) => (y.commission || 0) - (x.commission || 0) || (y.commRate || 0) - (x.commRate || 0));
  if (sort === "nocap") list = list.filter(p => !Object.keys(p.captions || {}).length);
  if (sort === "noclip") list = list.filter(p => !p.clip);
  return list;
}
// "14 ธ.ค. 21:05" (today: "วันนี้ 21:05")
function whenText(t) {
  if (!t) return "";
  const d = new Date(t), now = new Date();
  const hm = d.toLocaleTimeString("th-TH", { hour: "2-digit", minute: "2-digit" });
  return d.toDateString() === now.toDateString() ? "วันนี้ " + hm : d.toLocaleDateString("th-TH", { day: "numeric", month: "short" }) + " " + hm;
}
// where the clip went (background postClip records product.posted[platform] = time)
function postedText(posted = {}) {
  const parts = [posted.fbreels && "📘 FB", posted.shopeeip && "📱 Shopee", posted.telegram && "📲 ส่งเข้ามือถือ"].filter(Boolean);
  return parts.length ? " · โพสต์แล้ว: " + parts.join(", ") : "";
}
function renderProducts() {
  const list = visibleProducts();
  for (const id of picked) if (!products.some(p => p.id === id)) picked.delete(id);
  $("pCount").textContent = products.length;
  showPickCount();
  $("pAll").checked = list.length > 0 && list.every(p => picked.has(p.id));
  $("pList").innerHTML = list.map(p => `
    <div class="card prod${p.clip ? " made" : ""}" data-id="${p.id}">
      <input type="checkbox" class="pick" data-pick ${picked.has(p.id) ? "checked" : ""}>
      <img src="${esc(p.images?.[0] || "icon128.png")}" alt="">
      <div class="grow">
        <div class="t">${esc(p.title)}</div>
        <div class="small muted">${p.price ? "฿" + esc(p.price) + " · " : ""}${p.commRate ? `<span class="comm">💰 ${p.commRate}%</span> · ` : ""}${p.sold ? `<span class="sold">ขายแล้ว ${fmtSold(p.sold)}</span> · ` : ""}<span class="tag">${esc(p.site)}</span>
          ${p.link ? '<span class="tag link">มีลิงก์</span>' : ""}
          ${Object.keys(p.captions || {}).length ? '<span class="tag">มีแคปชัน</span>' : ""}
</div>
        ${p.clip ? `<div class="made-note">🎬 ทำคลิปแล้ว · ${whenText(p.clip.at)}${postedText(p.posted)}</div>` : ""}
        <div class="acts">
          <button class="sm btn" data-act="write">✍️ เขียนแคปชัน</button>
          ${p.clip ? `<button class="sm" data-act="watch" title="ดูคลิปที่ทำล่าสุด">▶️ ดูคลิป</button>` : ""}
          <button class="sm" data-act="clip" title="ทำคลิปขาย">${p.clip ? "🎬 ทำคลิปใหม่" : "🎬 คลิป"}</button>
          <button class="sm" data-act="open" title="เปิดหน้าสินค้า">↗️</button>
          <button class="sm" data-act="del" title="ลบ">🗑</button>
        </div>
      </div>
    </div>`).join("") || '<div class="muted center">ยังไม่มีสินค้า — พิมพ์ชื่อสินค้าหรือกดคำค้นมาแรงด้านบน แล้วค้นในหน้า Affiliate</div>';
}
function showPickCount() {
  $("bCount").textContent = $("bClipCount").textContent = $("pDelCount").textContent = $("pPickN").textContent = picked.size;
  $("pPickBar").hidden = !picked.size;
}
// 🗑 delete every ticked product at once
$("pDelPicked").addEventListener("click", async () => {
  const ids = new Set([...picked].filter(id => products.some(p => p.id === id)));
  if (!ids.size) return;
  const names = products.filter(p => ids.has(p.id)).slice(0, 5).map(p => "• " + p.title.slice(0, 50)).join("\n");
  if (!confirm(`ลบสินค้าที่ติ๊กไว้ ${ids.size} ชิ้น?\n\n${names}${ids.size > 5 ? `\n…และอีก ${ids.size - 5} ชิ้น` : ""}`)) return;
  products = products.filter(p => !ids.has(p.id));
  if (current && ids.has(current.id)) current = null;
  ids.forEach(id => picked.delete(id));
  await saveProducts();
  renderProducts();
});
$("pSort").addEventListener("change", renderProducts);
$("pAll").addEventListener("change", () => {
  visibleProducts().forEach(p => $("pAll").checked ? picked.add(p.id) : picked.delete(p.id));
  renderProducts();
});
$("pList").addEventListener("change", (e) => {
  if (!e.target.matches("[data-pick]")) return;
  const id = e.target.closest("[data-id]").dataset.id;
  e.target.checked ? picked.add(id) : picked.delete(id);
  showPickCount();
});

// ---------- 🔥 Hot products scan ----------
let hotItems = [];
const hotPicked = new Set();
const sameUrl = (u) => products.some(p => p.url.split("?")[0] === u);
function hotFiltered() {
  const min = +$("hMinSold").value || 0, lo = +$("hMinP").value || 0, hi = +$("hMaxP").value || Infinity;
  const minC = +$("hMinComm").value || 0;
  const key = {
    score: (i) => (i.commission || 0) * Math.max(i.sold || 0, 1) || i.sold || 0,
    comm: (i) => i.commission || 0, rate: (i) => i.commRate || 0, sold: (i) => i.sold || 0
  }[$("hSort").value];
  return hotItems
    .filter(i => i.sold >= min && (!minC || (i.commRate || 0) >= minC) && (!i.price || (+i.price >= lo && +i.price <= hi)))
    .sort((x, y) => key(y) - key(x) || (y.sold || 0) - (x.sold || 0));
}
function renderHot() {
  const list = hotFiltered();
  $("hBar").hidden = !hotItems.length;
  for (const u of [...hotPicked]) if (!list.some(i => i.url === u)) hotPicked.delete(u);
  $("hSel").textContent = hotPicked.size;
  $("hAll").checked = list.length > 0 && list.every(i => hotPicked.has(i.url) || sameUrl(i.url));
  $("hList").innerHTML = list.map((i, n) => `
    <label class="hot ${sameUrl(i.url) ? "have" : ""}" data-url="${esc(i.url)}">
      <input type="checkbox" class="pick" ${hotPicked.has(i.url) ? "checked" : ""} ${sameUrl(i.url) ? "disabled" : ""}>
      <img src="${esc(i.images[0] || "icon128.png")}" alt="">
      <div class="grow"><div class="t">${n + 1}. ${esc(i.title)}</div>
        <div class="small">${i.price ? "฿" + esc(i.price) + " · " : ""}${i.extra ? '<span class="tag">EXTRA</span> ' : ""}${i.commRate ? `<span class="comm">💰 ${i.commRate}%${i.commission ? " ≈฿" + i.commission : ""}</span> · ` : ""}<span class="sold">${i.sold ? "ขายแล้ว " + fmtSold(i.sold) : "ไม่มียอดขาย"}</span>${i.rating ? " · ⭐" + i.rating : ""}${sameUrl(i.url) ? " · มีในคลังแล้ว" : ""}</div></div>
    </label>`).join("") || (hotItems.length ? '<div class="muted center small">ไม่มีสินค้าตรงเงื่อนไข ลองลดยอดขายขั้นต่ำ</div>' : "");
}
$("hScan").addEventListener("click", async () => {
  $("hScan").disabled = true;
  msg($("hMsg"), "กำลังสแกน… (หน้าเว็บจะเลื่อนลงเองเพื่อโหลดสินค้าเพิ่ม)");
  const r = await send({ cmd: "scan", scrolls: +$("hScroll").value });
  $("hScan").disabled = false;
  if (r.error) return msg($("hMsg"), r.error, "err");
  mergeHot(r.items);   // scanning again (next page) adds to the list
  const hasComm = r.items.some(i => i.commRate);
  if (!hasComm && $("hSort").value !== "sold") $("hSort").value = "sold";
  msg($("hMsg"), `เจอ ${r.items.length} สินค้า (รวมในรายการ ${hotItems.length})${hasComm ? " พร้อมค่าคอม" : ""} • ไปหน้าถัดไปแล้วกดสแกนซ้ำเพื่อรวมเพิ่มได้`, "ok");
  renderHot();
});
["hMinSold", "hMinComm", "hMinP", "hMaxP"].forEach(id => $(id).addEventListener("input", renderHot));
$("hSort").addEventListener("change", renderHot);
function mergeHot(items) {
  const byUrl = new Map(hotItems.map(i => [i.url, i]));
  items.forEach(i => byUrl.set(i.url, { ...(byUrl.get(i.url) || {}), ...i }));
  hotItems = [...byUrl.values()];
}

// 💰 Shopee Affiliate Open API search
let oPage = 1;
async function offerSearch(page) {
  $("oSearch").disabled = $("oMore").disabled = true;
  msg($("hMsg"), "กำลังค้นใน Shopee Affiliate…");
  const r = await send({ cmd: "offers", keyword: $("oKey").value.trim(), sort: $("oSort").value, page });
  $("oSearch").disabled = $("oMore").disabled = false;
  if (r.error) return msg($("hMsg"), r.error, "err");
  oPage = page;
  if (page === 1) hotItems = [];
  mergeHot(r.items);
  $("oMore").hidden = !r.hasNext;
  if ($("oSort").value === "sold") $("hSort").value = "sold";
  else if ($("oSort").value === "commission") $("hSort").value = "rate";
  msg($("hMsg"), `หน้า ${page}: เจอ ${r.items.length} สินค้า (รวม ${hotItems.length}) • ลิงก์ Affiliate มาพร้อมแล้ว`, "ok");
  renderHot();
}
$("oApiSearch").addEventListener("click", () => offerSearch(1));
$("oMore").addEventListener("click", () => offerSearch(oPage + 1));
$("oKey").addEventListener("keydown", (e) => { if (e.key === "Enter") affPortalSearch(); });
$("oSearch").addEventListener("click", affPortalSearch);
$("oStop").addEventListener("click", async () => {
  $("oStop").disabled = true;
  msg($("hMsg"), "⏹ กำลังหยุด… (รอให้อ่านการ์ดที่ค้างอยู่จบ)");
  await send({ cmd: "affStop" });
});
let lastDebug = "";
$("hDebug").addEventListener("click", (e) => copy(lastDebug, e.target));
async function affPortalSearch() {
  const kw = $("oKey").value.trim();
  if (!kw) return msg($("hMsg"), "พิมพ์ชื่อสินค้าก่อน", "err");
  // search only: open "ข้อเสนอ ผลิตภัณฑ์" with the keyword; the owner ticks the products there, then presses ✅
  $("oSearch").disabled = true;
  msg($("hMsg"), `กำลังเปิดหน้า Shopee Affiliate แล้วค้น "${kw}"…`);
  const r = await send({ cmd: "affSearch", keyword: kw, pages: 0, getLinks: false });
  $("oSearch").disabled = false;
  if (r.error) return msg($("hMsg"), r.error, "err");
  if (r.searched) return msg($("hMsg"), `ค้น "${kw}" ให้แล้ว${r.count ? ` (เห็น ${r.count} สินค้าในหน้า)` : ""} → กด ➕ เข้าคลัง ใต้สินค้าที่ต้องการในหน้านั้นได้เลย`, "ok");
  const pages = 1;
  if (r.stopped && !r.items.length) return msg($("hMsg"), `⏹ หยุดค้น "${kw}" แล้ว — แก้คำค้นแล้วกดค้นหาใหม่ได้เลย`, "ok");
  hotItems = [];
  mergeHot(r.items);
  $("hSort").value = "score";
  lastDebug = JSON.stringify({ v: chrome.runtime.getManifest().version, pages, pagesRead: r.pagesRead, count: r.items.length, ...r.debug }, null, 1);
  $("hDebug").hidden = false;
  const withLink = r.items.filter(i => i.link).length;
  msg($("hMsg"), (r.stopped ? "⏹ หยุดแล้ว — " : "") + `"${kw}": อ่าน ${r.pagesRead}/${pages} หน้า เจอ ${r.items.length} สินค้า${withLink ? ` (มีลิงก์ ${withLink})` : ""} • เรียงตามความคุ้ม เปลี่ยนการเรียงได้ด้านล่าง`, "ok");
  renderHot();
}
// ✅ the owner ticks the cards on the portal page himself → those go straight into the product list, with links
$("hList").addEventListener("change", (e) => {
  const u = e.target.closest("[data-url]")?.dataset.url;
  if (!u) return;
  e.target.checked ? hotPicked.add(u) : hotPicked.delete(u);
  $("hSel").textContent = hotPicked.size;
});
$("hAll").addEventListener("change", () => {
  hotFiltered().forEach(i => { if (!sameUrl(i.url)) $("hAll").checked ? hotPicked.add(i.url) : hotPicked.delete(i.url); });
  renderHot();
});
$("hAdd").addEventListener("click", async () => {
  const add = hotItems.filter(i => hotPicked.has(i.url) && !sameUrl(i.url));
  if (!add.length) return msg($("hMsg"), "ยังไม่ได้เลือกสินค้า", "err");
  const now = Date.now();
  add.reverse().forEach((i, n) => products.unshift({ id: uid(), desc: "", link: "", captions: {}, ...i, addedAt: now + n }));
  hotPicked.clear();
  await saveProducts();
  renderHot(); renderProducts();
  msg($("hMsg"), `เพิ่ม ${add.length} สินค้าเข้าคลังแล้ว • ติ๊กเลือกในคลังแล้วใช้ ⚡ ทำทีละหลายสินค้า`, "ok");
});

// ---------- ⚡ Batch: affiliate links + AI captions ----------
let batchStop = false;
const wait = (ms) => new Promise(r => setTimeout(r, ms));
$("bStop").addEventListener("click", () => { batchStop = true; $("bStop").disabled = true; });
$("bRun").addEventListener("click", async () => {
  const list = products.filter(p => picked.has(p.id));
  if (!list.length) return msg($("bMsg"), "ติ๊ก ☑️ สินค้าในคลังก่อน", "err");
  if (!settings.geminiKey) return msg($("bMsg"), "ใส่ Gemini API key ในแท็บ ⚙️ ก่อน", "err");
  if (!settings.platforms.length) return msg($("bMsg"), "เลือกแพลตฟอร์มเริ่มต้นในแท็บ ⚙️ ก่อน", "err");
  batchStop = false;
  busy(true);
  $("bRun").disabled = true; $("bStop").hidden = false; $("bStop").disabled = false;
  let done = 0, skipped = 0, failed = 0;
  for (let n = 0; n < list.length && !batchStop; n++) {
    const p = list[n];
    const head = `(${n + 1}/${list.length}) ${p.title.slice(0, 40)}… `;
    if ($("bSkip").checked && Object.keys(p.captions || {}).length) { skipped++; continue; }
    if ($("bAff").checked && p.site === "Shopee" && !p.link && /^https?:/.test(p.url)) {
      msg($("bMsg"), head + "🔗 สร้างลิงก์ Affiliate");
      const a = await send({ cmd: "aff", url: p.url, subId: settings.subId });
      if (a.link) p.link = a.link;
      else if (/ล็อกอิน/.test(a.error || "")) { msg($("bMsg"), a.error, "err"); break; }
    }
    msg($("bMsg"), head + "✨ AI กำลังเขียน");
    const opts = { platforms: settings.platforms, tone: $("wTone").value, link: p.link || "", extra: "", useImage: true };
    let r = await send({ cmd: "write", product: p, opts });
    if (r.error && /โควตา|429/.test(r.error)) {          // free tier limit → wait a minute, try once more
      msg($("bMsg"), head + "⏳ โควตาเต็มชั่วคราว รอ 60 วินาที…");
      await wait(60000);
      if (!batchStop) r = await send({ cmd: "write", product: p, opts });
    }
    if (r.captions) { p.captions = { ...(p.captions || {}), ...r.captions }; done++; }
    else { failed++; p.lastError = r.error; }
    await saveProducts();
    renderProducts();
    if (n < list.length - 1 && !batchStop) await wait(4500);   // stay under the free-tier rate limit
  }
  $("bRun").disabled = false; $("bStop").hidden = true;
  busy(false);
  msg($("bMsg"), `${batchStop ? "หยุดแล้ว" : "เสร็จแล้ว"}: เขียนได้ ${done} • ข้าม ${skipped} • ไม่สำเร็จ ${failed}` +
    (done ? " • เปิด ✍️ ที่การ์ดสินค้าเพื่อดู/ตั้งเวลาโพสต์" : ""), failed && !done ? "err" : "ok");
});

$("pSearch").addEventListener("input", renderProducts);
// ▶️ the product's latest finished clip (IndexedDB "autopost-clips", newest 40 kept; else the file in Downloads)
async function findDownload(file) {
  if (!file || !chrome.downloads) return null;
  const name = file.split("/").pop();
  const list = await chrome.downloads.search({ filenameRegex: name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "$", exists: true, state: "complete" }).catch(() => []);
  return list.sort((a, b) => (b.startTime > a.startTime ? 1 : -1))[0] || null;
}
async function watchClip(p) {
  let c = p.clip?.clipId ? await getClip(p.clip.clipId).catch(() => null) : null;
  if (!c) {
    const all = (await clipTx("readonly", s => s.getAll()).catch(() => [])) || [];
    c = all.filter(x => x.productId === p.id).sort((a, b) => b.at - a.at)[0] || null;
  }
  const dl = await findDownload(p.clip?.file);
  if (!c?.blob) {
    if (dl) return chrome.downloads.show(dl.id);
    return alert("ไม่เจอคลิปนี้ในเครื่องแล้ว (ระบบเก็บไว้ 40 คลิปล่าสุด และไฟล์ใน Downloads ถูกย้าย/ลบ) — กด 🎬 ทำคลิปใหม่");
  }
  const url = URL.createObjectURL(c.blob);
  const box = document.createElement("div");
  box.className = "viewer";
  box.innerHTML = `<div class="vbox">
      <div class="row between"><b class="small">${esc(p.title).slice(0, 60)}</b><button class="sm" data-v="x">✕</button></div>
      <video src="${url}" controls autoplay playsinline></video>
      <div class="muted small">ทำเมื่อ ${new Date(c.at).toLocaleString("th-TH", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</div>
      <div class="row"><button class="sm btn grow" data-v="sp">📱 Shopee</button><button class="sm btn grow" data-v="fb">📘 Facebook</button><button class="sm btn grow" data-v="both">📘📱 ทั้ง 2 ที่</button></div>
      <div class="msg" data-v-msg></div>
      <div class="row">${dl ? `<button class="sm grow" data-v="dir">📂 เปิดในโฟลเดอร์</button>` : ""}<button class="sm grow" data-v="save">⬇️ บันทึกไฟล์</button></div>
    </div>`;
  const vmsg = (t, k) => msg(box.querySelector("[data-v-msg]"), t, k);
  const postBtns = () => box.querySelectorAll('[data-v="sp"],[data-v="fb"],[data-v="both"]');
  async function post(which) {
    if (!p.link && !/^https?:/.test(p.url || "") &&
        !confirm("สินค้านี้ยังไม่มีลิงก์ Affiliate — โพสต์จะไม่มีตะกร้าสินค้า\nกด OK เพื่อโพสต์ต่อ")) return;
    postBtns().forEach(x => x.disabled = true);
    await send({ cmd: "openClip", ids: [p.id] });        // the clip page shows the Shopee/iPhone progress (Facebook opens on top of it)
    let sp = null, fb = null;
    if (which !== "fb") {
      vmsg("📱 กำลังส่งงานไป iPhone…");
      sp = await send({ cmd: "postClip", id: c.id, platform: "shopeeip" });
      if (sp?.error && which === "both" && !confirm("📱 Shopee (iPhone) ไม่ได้เริ่ม:\n" + sp.error + "\n\nกด OK เพื่อโพสต์ Facebook อย่างเดียว")) {
        postBtns().forEach(x => x.disabled = false); return vmsg("Shopee: " + sp.error, "err");
      }
    }
    if (which !== "sp") { vmsg("📘 กำลังเปิด Facebook…"); fb = await send({ cmd: "postClip", id: c.id, platform: "fbreels" }); }
    postBtns().forEach(x => x.disabled = false);
    const errs = [sp?.error && "Shopee: " + sp.error, fb?.error && "Facebook: " + fb.error].filter(Boolean);
    if (errs.length) return vmsg(errs.join(" • "), "err");
    vmsg([sp && "📱 ส่งงานให้ iPhone แล้ว (ดูสถานะได้ในหน้าทำคลิป/การแจ้งเตือน)", fb && "📘 เปิด Facebook ในแท็บใหม่แล้ว"].filter(Boolean).join(" • "), "ok");
  }
  const close = () => { box.remove(); URL.revokeObjectURL(url); };
  box.addEventListener("click", (e) => {
    const v = e.target.closest("[data-v]")?.dataset.v;
    if (e.target === box || v === "x") close();
    else if (v === "dir") chrome.downloads.show(dl.id);
    else if (v === "sp" || v === "fb" || v === "both") post(v);
    else if (v === "save") {
      const a = document.createElement("a");
      a.href = url; a.download = (p.clip?.file || "clip.mp4").split("/").pop(); a.click();
    }
  });
  document.addEventListener("keydown", function onEsc(e) { if (e.key === "Escape") { close(); document.removeEventListener("keydown", onEsc); } });
  document.body.appendChild(box);
}
$("pList").addEventListener("click", async (e) => {
  const b = e.target.closest("button[data-act]");
  if (!b) return;
  const p = products.find(x => x.id === b.closest("[data-id]").dataset.id);
  if (!p) return;
  if (b.dataset.act === "write") {
    current = p; captions = { ...(p.captions || {}) };
    await chrome.storage.local.set({ currentId: p.id });
    showTab("write");
  } else if (b.dataset.act === "watch") {
    watchClip(p);
  } else if (b.dataset.act === "clip") {
    await chrome.storage.local.set({ currentId: p.id });
    send({ cmd: "openClip", ids: [p.id] });
  } else if (b.dataset.act === "open") {
    chrome.tabs.create({ url: /^https?:/.test(p.url) ? p.url : (p.link || "https://shopee.co.th/search?keyword=" + encodeURIComponent(p.title)) });
  } else if (b.dataset.act === "del") {
    if (!confirm("ลบสินค้านี้?")) return;
    products = products.filter(x => x !== p);
    if (current === p) current = null;
    await saveProducts();
    renderProducts();
  }
});

$("bClip").addEventListener("click", () => {
  const list = products.filter(p => picked.has(p.id)).map(p => p.id);
  if (!list.length) return msg($("bMsg"), "ติ๊ก ☑️ สินค้าในคลังก่อน", "err");
  send({ cmd: "openClip", ids: list });
});
// The clip page (another tab) also edits products: keep this panel in sync
chrome.storage.onChanged.addListener((ch, area) => {
  if (area === "local" && ch.queue && JSON.stringify(ch.queue.newValue) !== JSON.stringify(queue)) {
    queue = ch.queue.newValue || [];
    renderQueue();
  }
  if (area !== "local" || !ch.products) return;
  if (JSON.stringify(ch.products.newValue) === JSON.stringify(products)) return;
  products = ch.products.newValue || [];
  if (current) current = products.find(p => p.id === current.id) || null;
  renderProducts();
});

$("exportJson").addEventListener("click", () => {
  const blob = new Blob([JSON.stringify({ products, queue }, null, 2)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `autopost-${new Date().toLocaleDateString("sv-SE")}.json`;
  a.click();
});
$("importJson").addEventListener("change", async (e) => {
  const f = e.target.files[0];
  if (!f) return;
  try {
    const j = JSON.parse(await f.text());
    const have = new Set(products.map(p => p.id));
    (j.products || []).forEach(p => { if (p && p.id && !have.has(p.id)) products.push(p); });
    const haveQ = new Set(queue.map(q => q.id));
    (j.queue || []).forEach(q => { if (q && q.id && !haveQ.has(q.id)) queue.push(q); });
    await saveProducts(); await saveQueue();
    renderProducts();
    msg($("grabMsg"), "นำเข้าแล้ว", "ok");
  } catch (err) { msg($("grabMsg"), "ไฟล์ไม่ถูกต้อง", "err"); }
  e.target.value = "";
});

// ---------- ✍️ Write ----------
function platChips(el, chosen, name) {
  el.innerHTML = Object.entries(PLATFORMS).map(([k, P]) =>
    `<label><input type="checkbox" name="${name}" value="${k}" ${chosen.includes(k) ? "checked" : ""}>${P.name}</label>`).join("");
}
const chosenPlats = (name) => [...document.querySelectorAll(`input[name="${name}"]:checked`)].map(i => i.value);

function renderWrite() {
  $("wEmpty").hidden = !!current;
  $("wBody").hidden = !current;
  if (!current) return;
  const p = current;
  $("wProduct").innerHTML = `<div class="prod"><img src="${esc(p.images?.[0] || "icon128.png")}" alt="">
    <div><div class="t">${esc(p.title)}</div><div class="small muted">${p.price ? "฿" + esc(p.price) + " · " : ""}${esc(p.site)}</div></div></div>`;
  $("wLink").value = p.link || "";
  $("wAff").hidden = p.site !== "Shopee" || !/^https?:/.test(p.url);
  if (!document.querySelector('input[name="wp"]')) platChips($("wPlats"), settings.platforms, "wp");
  captions = { ...(p.captions || {}) };
  renderCaptions();
  if (!$("sStart").value) $("sStart").value = localInput(Date.now() + 10 * 60000);
}

function renderCaptions() {
  const keys = Object.keys(captions).filter(k => PLATFORMS[k]);
  $("wSched").hidden = !keys.length;
  $("wOut").innerHTML = keys.map(k => `
    <div class="card cap" data-p="${k}">
      <div class="h"><b>${PLATFORMS[k].name}</b><span class="small muted" data-len></span></div>
      <textarea>${esc(captions[k])}</textarea>
      <div class="row">
        <button class="sm btn" data-act="copy">📋 คัดลอก</button>
        <button class="sm" data-act="open">${q.clipId ? (q.platform === "telegram" ? "📱 ส่งเลย" : q.platform === "shopeeip" ? "📱 โพสต์ผ่าน iPhone เลย" : q.platform === "both" ? "📘📱 โพสต์ทั้ง 2 ที่เลย" : "📘 แนบคลิปแล้วเปิดหน้าโพสต์") : "↗️ เปิดหน้าโพสต์"}</button>
        <button class="sm" data-act="del" title="ลบแคปชันนี้">🗑</button>
      </div>
    </div>`).join("");
  $("wOut").querySelectorAll(".cap").forEach(updateLen);
}
function updateLen(card) {
  const k = card.dataset.p, n = [...card.querySelector("textarea").value].length, max = PLATFORMS[k].max;
  const el = card.querySelector("[data-len]");
  el.textContent = `${n}/${max}`;
  el.style.color = n > max ? "var(--bad)" : "";
}
$("wOut").addEventListener("input", async (e) => {
  const card = e.target.closest(".cap");
  if (!card) return;
  captions[card.dataset.p] = e.target.value;
  updateLen(card);
  current.captions = { ...captions };
  await saveProducts();
});
$("wOut").addEventListener("click", async (e) => {
  const b = e.target.closest("button[data-act]");
  if (!b) return;
  const k = b.closest(".cap").dataset.p;
  if (b.dataset.act === "copy") copy(captions[k], b);
  else if (b.dataset.act === "open") { await copy(captions[k]); send({ cmd: "openUpload", platform: k }); }
  else if (b.dataset.act === "del") { delete captions[k]; current.captions = { ...captions }; await saveProducts(); renderCaptions(); }
});

$("wLink").addEventListener("change", async () => { current.link = $("wLink").value.trim(); await saveProducts(); });
$("wAff").addEventListener("click", async () => {
  $("wAff").disabled = true;
  msg($("wMsg"), "กำลังสร้างลิงก์ Affiliate (เปิดแท็บเบื้องหลังชั่วคราว)…");
  const r = await send({ cmd: "aff", url: current.url, subId: settings.subId });
  $("wAff").disabled = false;
  if (r.error) return msg($("wMsg"), r.error, "err");
  current.link = r.link; $("wLink").value = r.link;
  await saveProducts();
  msg($("wMsg"), (r.cached ? "ใช้ลิงก์เดิม: " : "ได้ลิงก์แล้ว: ") + r.link, "ok");
});

$("wAI").addEventListener("click", async () => {
  const plats = chosenPlats("wp");
  if (!plats.length) return msg($("wMsg"), "เลือกแพลตฟอร์มอย่างน้อย 1 อัน", "err");
  $("wAI").disabled = true;
  msg($("wMsg"), "✨ AI กำลังเขียน…");
  const r = await send({ cmd: "write", product: current, opts: {
    platforms: plats, tone: $("wTone").value, link: $("wLink").value.trim(), extra: $("wExtra").value.trim(), useImage: $("wImg").checked
  } });
  $("wAI").disabled = false;
  if (r.error) return msg($("wMsg"), r.error, "err");
  Object.assign(captions, r.captions);
  current.captions = { ...captions };
  await saveProducts();
  msg($("wMsg"), "เขียนเสร็จแล้ว แก้ไขได้ในกล่องด้านล่าง", "ok");
  renderCaptions();
});
$("wTpl").addEventListener("click", async () => {
  for (const k of chosenPlats("wp")) {
    const r = await send({ cmd: "template", product: current, platform: k, link: $("wLink").value.trim() });
    captions[k] = r.text;
  }
  current.captions = { ...captions };
  await saveProducts();
  renderCaptions();
});

$("sAdd").addEventListener("click", async () => {
  let start = new Date($("sStart").value).getTime();
  if (!start) return msg($("wMsg"), "เลือกเวลาเริ่ม", "err");
  start = Math.max(start, Date.now());
  const gap = Math.max(0, +$("sGap").value || 0), jit = +$("sJit").value || 0;
  const keys = Object.keys(captions).filter(k => PLATFORMS[k] && captions[k].trim());
  keys.forEach((k, i) => {
    const j = jit ? Math.round((Math.random() * 2 - 1) * jit) : 0;
    queue.push({
      id: uid(), productId: current.id, title: current.title, image: current.images?.[0] || "",
      platform: k, caption: captions[k], at: Math.max(Date.now(), start + (i * gap + j) * 60000), status: "wait"
    });
  });
  await saveQueue();
  msg($("wMsg"), `เพิ่ม ${keys.length} โพสต์เข้าคิวแล้ว`, "ok");
});

// ---------- ⏰ Queue ----------
function renderQueue() {
  queue.sort((a, b) => a.at - b.at);
  const due = queue.filter(q => q.status === "due").length;
  $("dueBadge").hidden = !due; $("dueBadge").textContent = due;
  $("qList").innerHTML = queue.map(q => `
    <div class="card q ${q.status}" data-id="${q.id}">
      <div class="prod"><img src="${esc(q.image || "icon128.png")}" alt="" style="width:44px;height:44px">
        <div class="grow"><div class="t">${esc(q.title)}</div>
          <div class="small"><span class="tag">${q.clipId ? "🎬 " : ""}${esc(PLATFORMS[q.platform]?.name || CLIP_TARGETS[q.platform]?.name || q.platform)}</span>
            ${q.status === "done" ? "✅ โพสต์แล้ว" : q.status === "due" ? "🔴 ถึงเวลาแล้ว" : "🕒"} ${fmtTime(q.at)}${q.note ? `<div class="small muted">${esc(q.note)}</div>` : ""}</div></div></div>
      <div class="row">
        <button class="sm btn" data-act="copy">📋 คัดลอก</button>
        <button class="sm" data-act="open">${q.clipId ? (q.platform === "telegram" ? "📱 ส่งเลย" : q.platform === "shopeeip" ? "📱 โพสต์ผ่าน iPhone เลย" : q.platform === "both" ? "📘📱 โพสต์ทั้ง 2 ที่เลย" : "📘 แนบคลิปแล้วเปิดหน้าโพสต์") : "↗️ เปิดหน้าโพสต์"}</button>
        ${q.status !== "done" ? '<button class="sm" data-act="done">✅ โพสต์แล้ว</button>' : ""}
        <button class="sm" data-act="del">🗑</button>
      </div>
    </div>`).join("") || '<div class="muted center">ยังไม่มีคิว — เขียนแคปชันแล้วกด ➕ เพิ่มเข้าคิว</div>';
}
$("qList").addEventListener("click", async (e) => {
  const b = e.target.closest("button[data-act]");
  if (!b) return;
  const q = queue.find(x => x.id === b.closest("[data-id]").dataset.id);
  if (!q) return;
  const a = b.dataset.act;
  if (a === "copy") return copy(q.caption, b);
  if (a === "open" && q.clipId) {
    b.disabled = true;
    let r;
    if (q.platform === "both") {   // Shopee via iPhone first, then Facebook Reels
      const sp = await send({ cmd: "postClip", id: q.clipId, platform: "shopeeip" });
      const fb = await send({ cmd: "postClip", id: q.clipId, platform: "fbreels" });
      const errs = [sp?.error && "Shopee: " + sp.error, fb?.error && "Facebook: " + fb.error].filter(Boolean);
      r = errs.length ? { error: errs.join(" • ") } : {};
      if (!errs.length) { q.status = "done"; q.note = "Shopee: ส่งงานให้ iPhone แล้ว • Facebook: เปิดหน้าโพสต์แล้ว"; }
    } else r = await send({ cmd: "postClip", id: q.clipId, platform: q.platform });
    b.disabled = false;
    if (r?.error) { q.note = r.error; }
    else if (q.platform === "telegram") { q.status = "done"; q.note = "ส่งเข้ามือถือแล้ว"; }
    else if (q.platform === "shopeeip") { q.status = "done"; q.note = "ส่งงานให้ iPhone แล้ว"; }
    await saveQueue(); return renderQueue();
  }
  if (a === "open") { await copy(q.caption); return send({ cmd: "openUpload", platform: q.platform }); }
  if (a === "done") q.status = "done";
  if (a === "del") queue = queue.filter(x => x !== q);
  await saveQueue();
  renderQueue();
});
$("qClear").addEventListener("click", async () => {
  queue = queue.filter(q => q.status !== "done");
  await saveQueue();
  renderQueue();
});

// Keep in sync when the background marks posts as due
chrome.storage.onChanged.addListener((ch) => {
  if (ch.queue) { queue = ch.queue.newValue || []; renderQueue(); }
});

// ---------- ⚙️ Settings ----------
function renderSettings() {
  $("setKey").value = settings.geminiKey;
  $("setModel").value = settings.geminiModel;
  $("setSub").value = settings.subId;
  $("setAppId").value = settings.shopeeAppId || "";
  $("oApi").hidden = !(settings.shopeeAppId && settings.shopeeSecret);
  $("setSecret").value = settings.shopeeSecret || "";
  platChips($("setPlats"), settings.platforms, "sp");
  $("setTgToken").value = settings.tgToken || "";
  $("setTgChat").value = settings.tgChat || "";
  $("tgState").textContent = settings.tgToken && settings.tgChat ? "✅ ตั้งค่าแล้ว" : "";
  $("setAzKey").value = settings.azureKey || "";
  $("setAzRegion").value = settings.azureRegion || "southeastasia";
  $("azState").textContent = settings.azureKey ? "✅ Azure ตั้งค่าแล้ว" : "";
}
// 🔊 voice tests: the Azure test uses the key typed in the box (saved or not)
async function playVoice(r) {
  const ac = new AudioContext();
  let buf;
  if (r.encoded) buf = await ac.decodeAudioData(r.encoded);
  else { buf = ac.createBuffer(1, r.pcm.length, r.rate); const ch = buf.getChannelData(0); for (let i = 0; i < r.pcm.length; i++) ch[i] = r.pcm[i] / 32768; }
  const s = ac.createBufferSource(); s.buffer = buf; s.connect(ac.destination); s.start();
}
const SAMPLE = "สวัสดีครับ นี่คือเสียงพากย์ทดสอบ พัดลมไร้สาย ราคาเริ่มต้นเพียง หนึ่งพันเจ็ดร้อยสามสิบบาท กดตะกร้าได้เลย";
$("azTest").addEventListener("click", async () => {
  const key = $("setAzKey").value.trim(), region = $("setAzRegion").value.trim() || "southeastasia";
  if (!key) return msg($("azMsg"), "วาง KEY 1 ก่อน", "err");
  msg($("azMsg"), "กำลังขอเสียงจาก Azure…");
  const { settings: stored = {} } = await chrome.storage.local.get("settings");
  await chrome.storage.local.set({ settings: { ...stored, azureKey: key, azureRegion: region } });
  const r = await azureTTS(SAMPLE, "Kore", "");
  if (r.error) return msg($("azMsg"), r.error, "err");
  await playVoice(r);
  $("azState").textContent = "✅ Azure ตั้งค่าแล้ว";
  msg($("azMsg"), `✅ ใช้ได้ (${r.label}) — บันทึก key ไว้แล้ว`, "ok");
});
$("macTest").addEventListener("click", async () => {
  msg($("azMsg"), "กำลังให้ Mac อ่านออกเสียง…");
  const r = await macTTS(SAMPLE, "Kore", "");
  if (r.error) return msg($("azMsg"), r.error, "err");
  await playVoice(r);
  msg($("azMsg"), `✅ เสียง Mac ใช้ได้ (${r.label})`, "ok");
});
$("tgFind").addEventListener("click", async () => {
  const token = $("setTgToken").value.trim();
  if (!token) return msg($("tgMsg"), "วาง Bot token ก่อน", "err");
  try { const c = await tgFindChat(token); $("setTgChat").value = c.id; msg($("tgMsg"), `เจอแล้ว: ${c.name} (${c.id}) → กด 📨 ทดสอบ แล้ว 💾 บันทึก`, "ok"); }
  catch (e) { msg($("tgMsg"), e.message, "err"); }
});
$("tgTest").addEventListener("click", async () => {
  const token = $("setTgToken").value.trim(), chat = $("setTgChat").value.trim();
  if (!token || !chat) return msg($("tgMsg"), "ใส่ token และ Chat ID ก่อน", "err");
  try { await tgCall("sendMessage", new URLSearchParams({ chat_id: chat, text: "✅ AutoPost Studio เชื่อมต่อแล้ว คลิปจะถูกส่งมาที่แชตนี้" }), token); msg($("tgMsg"), "ส่งแล้ว ดูใน Telegram ได้เลย อย่าลืมกด 💾 บันทึก", "ok"); }
  catch (e) { msg($("tgMsg"), "ส่งไม่สำเร็จ: " + e.message, "err"); }
});
$("setSave").addEventListener("click", async () => {
  const { settings: stored = {} } = await chrome.storage.local.get("settings");
  settings = {
    ...settings, ...stored,            // keep other stored settings (clip options, TTS model…)
    tgToken: $("setTgToken").value.trim(), tgChat: $("setTgChat").value.trim(),
    azureKey: $("setAzKey").value.trim(), azureRegion: $("setAzRegion").value.trim() || "southeastasia",
    geminiKey: $("setKey").value.trim(), geminiModel: $("setModel").value.trim() || DEFAULTS.geminiModel,
    subId: $("setSub").value.trim(), platforms: chosenPlats("sp"),
    shopeeAppId: $("setAppId").value.trim(), shopeeSecret: $("setSecret").value.trim()
  };
  await chrome.storage.local.set({ settings });
  platChips($("wPlats"), settings.platforms, "wp");
  msg($("setMsg"), "บันทึกแล้ว ✓", "ok");
});

$("copyInstall").addEventListener("click", (e) => copy("https://kengamp2555.github.io/affiliate/", e.target));

// ---------- Start ----------
// remember the last choices: search pages, "เอา ลิงก์", filters, sorting, tone, batch options, queue spacing
rememberUI("panel", ["tCat", "oSort", "hScroll", "hMinSold", "hMinComm", "hMinP", "hMaxP", "hSort", "pSort", "wTone", "wImg", "bAff", "bSkip", "sGap", "sJit"]);
load().then(() => {
  renderProducts();
  renderSettings();
  renderQueue();
  if (!settings.geminiKey) msg($("grabMsg"), "เริ่มต้น: ใส่ Gemini API key ในแท็บ ⚙️ เพื่อให้ AI เขียนแคปชันได้");
  loadTrends(false);
});
// open ready to type
window.focus(); $("oKey").focus();
setTimeout(() => { if (document.activeElement !== $("oKey") && $("tab-products").offsetParent) $("oKey").focus(); }, 300);

// ---------- 📈 trending search words this week (Gemini + Google Search, cached 3 days) ----------
let trends = null;
function renderTrends() {
  const cat = $("tCat").value;
  const list = (trends?.items || []).filter(t => !cat || t.cat === cat);
  $("tSrc").textContent = trends ? `· ${trends.web ? "🌐 จาก Google" : "🤖 AI คาดการณ์"} ${new Date(trends.at).toLocaleDateString("th-TH", { day: "numeric", month: "short" })}` : "";
  $("tList").innerHTML = list.map(t => `<button class="h${t.hot || 1}" data-kw="${esc(t.kw)}" title="${esc((t.cat ? t.cat + " · " : "") + (t.why || ""))}">${t.hot >= 3 ? "🔥" : ""}${esc(t.kw)}</button>`).join("")
    || (trends ? `<span class="muted small">ไม่มีคำในหมวดนี้</span>` : "");
}
async function loadTrends(force) {
  const { trendCache } = await chrome.storage.local.get("trendCache");
  if (trendCache) { trends = trendCache; renderTrends(); }
  if (!force && trendCache && Date.now() - trendCache.at < 3 * 864e5) return;
  if (!settings.geminiKey) return msg($("tMsg"), "ใส่ Gemini API key ในแท็บ ⚙️ ก่อน ถึงจะดูคำค้นมาแรงได้", "err");
  $("tRefresh").disabled = true;
  msg($("tMsg"), "กำลังค้นเทรนด์สินค้าสัปดาห์นี้จาก Google…");
  const r = await trendKeywords();
  $("tRefresh").disabled = false;
  if (r.error) return msg($("tMsg"), r.error, "err");
  trends = { at: Date.now(), web: r.web, items: r.items };
  await chrome.storage.local.set({ trendCache: trends });
  msg($("tMsg"), "");
  renderTrends();
}
$("tCat").addEventListener("change", renderTrends);
$("tRefresh").addEventListener("click", () => loadTrends(true));
$("tList").addEventListener("click", (e) => {
  const b = e.target.closest("button[data-kw]");
  if (!b) return;
  $("oKey").value = b.dataset.kw;
  affPortalSearch();
});
