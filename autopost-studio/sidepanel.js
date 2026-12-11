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
    $("uStatus").textContent = "กำลังเช็ค…";
    const upd = await send({ cmd: "checkUpdate" });
    $("uCheck").disabled = false;
    show(upd);
    $("uStatus").textContent = upd ? `🔔 มีเวอร์ชันใหม่ ${upd.version}` : `ใช้เวอร์ชันล่าสุดอยู่แล้ว ✓ (v${VER})`;
  });
})();

// ---------- 📦 Products ----------
$("grab").addEventListener("click", async () => {
  $("grab").disabled = true;
  msg($("grabMsg"), "กำลังอ่านหน้าสินค้า…");
  const r = await send({ cmd: "grab" });
  $("grab").disabled = false;
  if (r.error) return msg($("grabMsg"), r.error, "err");
  const p = r.product;
  const dup = products.find(x => x.url.split("?")[0] === p.url.split("?")[0]);
  if (dup) {
    Object.assign(dup, { title: p.title, price: p.price || dup.price, desc: p.desc || dup.desc, images: p.images.length ? p.images : dup.images });
    msg($("grabMsg"), "อัปเดตสินค้าเดิมแล้ว: " + p.title, "ok");
  } else {
    products.unshift({ id: uid(), ...p, link: "", captions: {}, addedAt: Date.now() });
    msg($("grabMsg"), "เพิ่มแล้ว: " + p.title, "ok");
  }
  await saveProducts();
  renderProducts();
});

function renderProducts() {
  const q = $("pSearch").value.trim().toLowerCase();
  const list = products.filter(p => !q || p.title.toLowerCase().includes(q));
  $("pCount").textContent = products.length;
  $("pList").innerHTML = list.map(p => `
    <div class="card prod" data-id="${p.id}">
      <img src="${esc(p.images?.[0] || "icon128.png")}" alt="">
      <div class="grow">
        <div class="t">${esc(p.title)}</div>
        <div class="small muted">${p.price ? "฿" + esc(p.price) + " · " : ""}<span class="tag">${esc(p.site)}</span>
          ${p.link ? '<span class="tag link">มีลิงก์</span>' : ""}
          ${Object.keys(p.captions || {}).length ? '<span class="tag">มีแคปชัน</span>' : ""}</div>
        <div class="acts">
          <button class="sm btn" data-act="write">✍️ เขียนแคปชัน</button>
          <button class="sm" data-act="open" title="เปิดหน้าสินค้า">↗️</button>
          <button class="sm" data-act="del" title="ลบ">🗑</button>
        </div>
      </div>
    </div>`).join("") || '<div class="muted center">ยังไม่มีสินค้า — เปิดหน้าสินค้าแล้วกด ➕</div>';
}
$("pSearch").addEventListener("input", renderProducts);
$("pList").addEventListener("click", async (e) => {
  const b = e.target.closest("button[data-act]");
  if (!b) return;
  const p = products.find(x => x.id === b.closest("[data-id]").dataset.id);
  if (!p) return;
  if (b.dataset.act === "write") {
    current = p; captions = { ...(p.captions || {}) };
    await chrome.storage.local.set({ currentId: p.id });
    showTab("write");
  } else if (b.dataset.act === "open") {
    chrome.tabs.create({ url: p.url });
  } else if (b.dataset.act === "del") {
    if (!confirm("ลบสินค้านี้?")) return;
    products = products.filter(x => x !== p);
    if (current === p) current = null;
    await saveProducts();
    renderProducts();
  }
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
  $("wAff").hidden = p.site !== "Shopee";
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
        <button class="sm" data-act="open">↗️ เปิดหน้าโพสต์</button>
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
          <div class="small"><span class="tag">${esc(PLATFORMS[q.platform]?.name || q.platform)}</span>
            ${q.status === "done" ? "✅ โพสต์แล้ว" : q.status === "due" ? "🔴 ถึงเวลาแล้ว" : "🕒"} ${fmtTime(q.at)}</div></div></div>
      <div class="row">
        <button class="sm btn" data-act="copy">📋 คัดลอก</button>
        <button class="sm" data-act="open">↗️ เปิดหน้าโพสต์</button>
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
  platChips($("setPlats"), settings.platforms, "sp");
}
$("setSave").addEventListener("click", async () => {
  settings = {
    geminiKey: $("setKey").value.trim(), geminiModel: $("setModel").value.trim() || DEFAULTS.geminiModel,
    subId: $("setSub").value.trim(), platforms: chosenPlats("sp")
  };
  await chrome.storage.local.set({ settings });
  platChips($("wPlats"), settings.platforms, "wp");
  msg($("setMsg"), "บันทึกแล้ว ✓", "ok");
});

// ---------- Start ----------
load().then(() => {
  renderProducts();
  renderSettings();
  renderQueue();
  if (!settings.geminiKey) msg($("grabMsg"), "เริ่มต้น: ใส่ Gemini API key ในแท็บ ⚙️ เพื่อให้ AI เขียนแคปชันได้");
});
