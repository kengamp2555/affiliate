// 🎬 Sales clip maker: product images + AI script + AI voice-over → vertical 9:16 video (canvas + MediaRecorder).
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const wait = (ms) => new Promise(r => setTimeout(r, ms));
const send = (msg) => chrome.runtime.sendMessage(msg);
function msg(text, kind) { const el = $("msg"); el.textContent = text || ""; el.className = "msg" + (kind ? " " + kind : ""); }

const FONT = '"Sukhumvit Set","Noto Sans Thai","Thonburi","Leelawadee UI",Tahoma,sans-serif';
const THEMES = {
  shopee: { a: "#ee4d2d", b: "#ff7337", box: "#ee4d2d", hook: "#ffe14d", hookText: "#1f1d2b", bg1: "#2a0f08", bg2: "#5a1d0f" },
  pink:   { a: "#db2777", b: "#f472b6", box: "#db2777", hook: "#fff", hookText: "#9d174d", bg1: "#2b0a1c", bg2: "#5b1340" },
  dark:   { a: "#d4a017", b: "#f5c84c", box: "#111", hook: "#f5c84c", hookText: "#111", bg1: "#050505", bg2: "#2a2410" },
  fresh:  { a: "#16a34a", b: "#4ade80", box: "#15803d", hook: "#fef08a", hookText: "#14532d", bg1: "#052e16", bg2: "#14532d" },
  blue:   { name: "ฟ้าน้ำเงิน", a: "#2563eb", b: "#60a5fa", box: "#1d4ed8", hook: "#fde047", hookText: "#1e3a8a", bg1: "#020617", bg2: "#1e3a8a", sticker: "#fde047" },
  purple: { name: "ม่วง", a: "#7c3aed", b: "#a78bfa", box: "#6d28d9", hook: "#f0abfc", hookText: "#3b0764", bg1: "#1e0b3a", bg2: "#4c1d95", sticker: "#fef08a" },
  red:    { name: "แดงลดราคา", a: "#dc2626", b: "#f87171", box: "#b91c1c", hook: "#fde047", hookText: "#7f1d1d", bg1: "#1f0505", bg2: "#7f1d1d", sticker: "#fde047" },
  teal:   { name: "เขียวมิ้นต์", a: "#0d9488", b: "#5eead4", box: "#0f766e", hook: "#fff", hookText: "#134e4a", bg1: "#042f2e", bg2: "#115e59", sticker: "#fef9c3" },
  sunset: { name: "ส้มชมพู", a: "#f97316", b: "#ec4899", box: "#ea580c", hook: "#fff", hookText: "#9a3412", bg1: "#3b0a2a", bg2: "#9a3412", sticker: "#fff1a8" },
  neon:   { name: "ดำนีออน", a: "#84cc16", b: "#bef264", box: "#111", hook: "#bef264", hookText: "#111", bg1: "#000", bg2: "#1a2e05", sticker: "#bef264" },
  cream:  { name: "ครีมน้ำตาล", a: "#92400e", b: "#d97706", box: "#78350f", hook: "#fef3c7", hookText: "#78350f", bg1: "#1c1007", bg2: "#78350f", sticker: "#fef3c7" }
};
// 🎨 fonts bundled in fonts/ (SIL OFL); registered for every weight so canvas never fakes bold
const FONTS = {
  sys: { name: "ระบบ (สุขุมวิท)" },
  kanit: { name: "Kanit", file: "Kanit-ExtraBold.ttf" }, prompt: { name: "Prompt", file: "Prompt-Bold.ttf" },
  mitr: { name: "Mitr", file: "Mitr-SemiBold.ttf" }, chakra: { name: "Chakra Petch", file: "ChakraPetch-Bold.ttf" },
  bai: { name: "Bai Jamjuree", file: "BaiJamjuree-Bold.ttf" }, mali: { name: "Mali (น่ารัก)", file: "Mali-Bold.ttf" },
  itim: { name: "Itim (ลายมือ)", file: "Itim-Regular.ttf" }, sriracha: { name: "Sriracha (ลายมือ)", file: "Sriracha-Regular.ttf" }
};
const fontsReady = Promise.all(Object.entries(FONTS).filter(([, f]) => f.file).map(([k, f]) =>
  new FontFace("AP-" + k, `url(fonts/${f.file})`, { weight: "100 900" }).load().then(ff => document.fonts.add(ff)).catch(() => {})));
const STICKERS = { circle: "วงกลม", burst: "ดาวระเบิด", tag: "ป้ายแท็ก", ribbon: "ริบบิ้น" };
const BOXES = { round: "มุมมน", pill: "แคปซูล", slant: "เอียง", outline: "ขอบสี", block: "เงาทึบ" };
let FF = FONT, BOX = "round";      // font stack + text-box style of the frame being drawn
// the clip's look: each "🎲" control picks once per product (kept in pick.look like the random voice)
function look() {
  const opts = { theme: Object.keys(THEMES), font: Object.keys(FONTS), sticker: Object.keys(STICKERS), box: Object.keys(BOXES) };
  const L = {};
  for (const [k, id] of [["theme", "theme"], ["font", "fontSel"], ["sticker", "stickerSel"], ["box", "boxSel"]]) {
    let v = $(id)?.value || opts[k][0];
    if (v === "random") { pick.look ||= {}; v = pick.look[k] ||= randOf(opts[k], lastPick.look?.[k]); }
    L[k] = v;
  }
  return L;
}
const fontStack = (k) => FONTS[k]?.file ? `"AP-${k}",${FONT}` : FONT;

let products = [];
let P = null;              // current product
let media = [];            // [{src, kind:"img"|"video", bmp|el, bg, on}]
let S = { hook: "", scenes: [], cta: "กดตะกร้าเลย 🛒", caption: "" };
let voiceCache = { key: "", buf: null };
var pick = {}, lastPick = {};   // 🎲 random voice / style / song chosen for the current clip (kept for preview + record)
let songs = [];                  // music list: [{id, name}] (files in IndexedDB "autopost-music")
const musicDecoded = new Map();
let ac = null;
let running = null;        // {stop()}
let stopAll = false;
const ids = (new URLSearchParams(location.search).get("ids") || "").split(",").filter(Boolean);

const getAC = () => (ac ||= new AudioContext());

// ---------- products ----------
async function loadProducts() {
  ({ products = [] } = await chrome.storage.local.get("products"));
}
async function patchProduct(id, patch) {
  const { products: list = [] } = await chrome.storage.local.get("products");
  const p = list.find(x => x.id === id);
  if (!p) return;
  Object.assign(p, patch);
  await chrome.storage.local.set({ products: list });
  products = list;
  if (P?.id === id) Object.assign(P, patch);
}
function fillSelect() {
  const order = ids.length ? [...ids.map(i => products.find(p => p.id === i)).filter(Boolean), ...products.filter(p => !ids.includes(p.id))] : products;
  $("prod").innerHTML = order.map(p => `<option value="${p.id}">${ids.includes(p.id) ? "☑️ " : ""}${esc(p.title.slice(0, 80))}${p.price ? " — ฿" + esc(p.price) : ""}</option>`).join("")
    || "<option value=''>ยังไม่มีสินค้าในคลัง</option>";
  if (ids.length > 1) { $("queueInfo").hidden = false; $("queueInfo").textContent = `เลือกมา ${ids.length} สินค้า — กด ⚡ เพื่อทำคลิปให้ครบทุกตัว`; }
}

// ---------- media ----------
const hiRes = (u) => u.replace(/_tn(?=$|[@?])/, "").replace(/@resize_[^?]*/, "");
async function fetchBitmap(url) {
  for (const u of [...new Set([hiRes(url), url])]) {
    try {
      const r = await fetch(u);
      if (!r.ok) continue;
      const b = await r.blob();
      if (!/^image\//.test(b.type)) continue;
      return await createImageBitmap(b);
    } catch (e) { /* try next */ }
  }
  return null;
}
function makeBg(src, w, h) {
  // Blurred, darkened cover of the image, prerendered once (blur per frame is too slow)
  const c = new OffscreenCanvas(Math.round(w / 4), Math.round(h / 4));
  const x = c.getContext("2d");
  x.filter = "blur(10px) brightness(0.55) saturate(1.2)";
  drawCover(x, src, -20, -20, c.width + 40, c.height + 40, 1, 0);
  return c;
}
// p.images = the product's own photos (cover first); p.imagePool = everything grabbed from the product page;
// p.clipImages = the photos ticked for the clip (remembered per product)
const imgMode = () => $("imgMode").value;
const imgCount = () => +$("imgCount").value || 4;
async function loadMedia(p) {
  media = [];
  renderImgs("กำลังโหลดรูป…");
  const pool = imgMode() === "manual" ? (p.imagePool || []) : (p.clipImages || []);
  const urls = [...new Set([...(p.images || []), ...pool])].filter(u => /^(https?:|data:image\/)/.test(u)).slice(0, 24);
  const bmps = await Promise.all(urls.map(fetchBitmap));
  const own = new Set(p.images || []);
  bmps.forEach((bmp, i) => {
    if (!bmp) return;
    const on = p.clipImages ? p.clipImages.includes(urls[i]) : own.has(urls[i]) && bmp.width >= 200;
    media.push({ src: urls[i], kind: "img", bmp, on });
  });
  if (!media.some(m => m.on) && media[0]) media[0].on = true;
  prepBgs();
  renderImgs();
}
const saveSelection = () => P && patchProduct(P.id, { clipImages: media.filter(m => m.on && /^(https?:|data:image\/)/.test(m.src)).map(m => m.src) });

// ---------- which photos show the same product as the cover? ----------
async function thumbB64(bmp, size = 256) {
  const r = size / Math.max(bmp.width, bmp.height);
  const c = new OffscreenCanvas(Math.max(1, Math.round(bmp.width * r)), Math.max(1, Math.round(bmp.height * r)));
  c.getContext("2d").drawImage(bmp, 0, 0, c.width, c.height);
  const buf = new Uint8Array(await (await c.convertToBlob({ type: "image/jpeg", quality: 0.8 })).arrayBuffer());
  let str = "";
  for (let i = 0; i < buf.length; i += 0x8000) str += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
  return btoa(str);
}
// Gemini looks at the cover + candidates → indices of candidates that are the same product, best first
async function aiSameProduct(cover, cands) {
  const parts = [{ text: `รูปที่ 0 คือรูปปกของสินค้า "${P.title}"
รูปที่ 1-${cands.length} คือรูปที่ดึงมาจากหน้าสินค้า ซึ่งอาจปนรูปสินค้าอื่น (สินค้าแนะนำ / ร้านอื่น) รูปคน รูปโปรไฟล์ แบนเนอร์ หรือโลโก้
เลือกเฉพาะรูปที่เป็น "สินค้าชิ้นเดียวกับรูปปก" (มุมอื่น สีอื่นของรุ่นเดียวกัน ภาพขยายรายละเอียด ภาพตารางขนาด/สเปกของสินค้านี้ หรือภาพใช้งานจริงที่เห็นสินค้านี้ชัด)
ห้ามเลือกสินค้าชนิดอื่น รูปคนที่ไม่ได้ใช้สินค้านี้ แบนเนอร์โปรโมชัน หรือรูปเกือบว่าง
เรียงจากรูปที่ดีที่สุดสำหรับทำคลิปขาย ตอบ JSON เท่านั้น: {"same":[เลขรูป,...]}` }];
  parts.push({ text: "รูปที่ 0 (ปก):" }, { inline_data: { mime_type: "image/jpeg", data: await thumbB64(cover.bmp) } });
  for (let i = 0; i < cands.length; i++)
    parts.push({ text: `รูปที่ ${i + 1}:` }, { inline_data: { mime_type: "image/jpeg", data: await thumbB64(cands[i].bmp, 192) } });
  const g = await geminiGenerate(parts, { temperature: 0, responseMimeType: "application/json" });
  if (g.error) return g;
  const o = geminiJSONText(g.json);
  if (!o || !Array.isArray(o.same)) return { error: "อ่านผลจาก AI ไม่ได้" };
  return { order: [...new Set(o.same.map(Number))].filter(i => i >= 1 && i <= cands.length).map(i => i - 1) };
}
// No-AI fallback: colour histogram of the object (near-white background ignored), compared with the cover
function colorHist(bmp) {
  const c = new OffscreenCanvas(48, 48), x = c.getContext("2d");
  x.drawImage(bmp, 0, 0, 48, 48);
  const d = x.getImageData(0, 0, 48, 48).data, h = new Float32Array(64);
  let n = 0;
  for (let i = 0; i < d.length; i += 4) {
    if (d[i] > 235 && d[i + 1] > 235 && d[i + 2] > 235) continue;
    h[(d[i] >> 6) * 16 + (d[i + 1] >> 6) * 4 + (d[i + 2] >> 6)]++; n++;
  }
  if (n) for (let i = 0; i < 64; i++) h[i] /= n;
  return h;
}
function localSameProduct(cover, cands) {
  const hc = colorHist(cover.bmp);
  return cands.map((m, i) => { const h = colorHist(m.bmp); let s = 0; for (let k = 0; k < 64; k++) s += Math.min(hc[k], h[k]); return { i, s }; })
    .filter(x => x.s >= 0.5).sort((a, b) => b.s - a.s).map(x => x.i);
}
// Tick the cover + the (count-1) best matching photos. Auto mode also hides the photos that don't match.
async function pickSameAsCover(hideOthers) {
  const imgs = media.filter(m => m.kind === "img");
  if (imgs.length < 2) return { picked: imgs.length };
  const cover = imgs[0], cands = imgs.slice(1);
  let order, how = "AI";
  const r = await aiSameProduct(cover, cands);
  if (r.error) { order = localSameProduct(cover, cands); how = "เทียบสี (AI ใช้ไม่ได้: " + r.error + ")"; }
  else order = r.order;
  const keep = new Set([cover, ...order.slice(0, imgCount() - 1).map(i => cands[i])]);
  for (const m of imgs) m.on = keep.has(m);
  if (hideOthers) media = media.filter(m => m.kind !== "img" || keep.has(m));
  renderImgs();
  await saveSelection();
  return { picked: keep.size, matched: order.length, how };
}
$("pickSame").addEventListener("click", async () => {
  $("pickSame").disabled = true; msg("🤖 กำลังดูว่ารูปไหนเป็นสินค้าเดียวกับปก…");
  const r = await pickSameAsCover(false);
  $("pickSame").disabled = false;
  msg(`เลือกไว้ ${r.picked} รูป (เจอรูปที่ตรงกับปก ${r.matched ?? 0} รูป • ${r.how || ""}) — คลิกรูปเพื่อแก้เองได้`, "ok");
});

function prepBgs() {
  const { W, H } = dims();
  for (const m of media) if (m.kind === "img") m.bg = makeBg(m.bmp, W, H);
}
function renderImgs(note) {
  $("imgs").innerHTML = media.map((m, i) => `<div class="im ${m.on ? "" : "off"}" data-i="${i}">${m.kind === "video"
    ? `<video src="${m.src}" muted></video><span>🎞</span>` : `<img src="${esc(m.src)}">`}${i === 0 && m.kind === "img" ? "<b>ปก</b>" : ""}</div>`).join("")
    || `<div class="muted small">${note || "ไม่มีรูป — กด 📥 ดึงรูปเพิ่ม หรือ ➕ เพิ่มรูปจากเครื่อง"}</div>`;
  drawFrame(0.6);
}
$("imgs").addEventListener("click", (e) => {
  const el = e.target.closest("[data-i]");
  if (!el) return;
  const m = media[+el.dataset.i];
  m.on = !m.on;
  if (!media.some(x => x.on)) m.on = true;
  renderImgs();
  saveSelection();
});
$("addFiles").addEventListener("change", async (e) => {
  for (const f of e.target.files) {
    const src = URL.createObjectURL(f);
    if (f.type.startsWith("video/")) {
      const el = document.createElement("video");
      el.src = src; el.muted = true; el.playsInline = true; el.loop = true;
      await new Promise(r => { el.onloadeddata = r; el.onerror = r; });
      if (el.videoWidth) media.unshift({ src, kind: "video", el, on: true });
    } else {
      try { const bmp = await createImageBitmap(f); const { W, H } = dims(); media.unshift({ src, kind: "img", bmp, on: true, bg: makeBg(bmp, W, H) }); } catch (err) {}
    }
  }
  e.target.value = "";
  renderImgs();
});
// Open the product page in a background tab and make sure it IS this product (a wrong stored url opened another
// product: wrong price, options and photos). Falls back to the affiliate link; fixes P.url when the link is right.
async function readProductPage() {
  const wrong = [];
  for (const url of [P.urlBad ? "" : P.url, P.link].filter(u => /^https?:/.test(u || ""))) {
    const r = await send({ cmd: "grabUrl", url });
    if (r?.error || !r?.product) { if (url === P.url) continue; return r || { error: "อ่านหน้าสินค้าไม่ได้" }; }
    if (sameProduct(P.title, r.product.title)) {
      if (url !== P.url || P.urlBad) {
        // the stored url was another product: its price and photos came from that page too — start clean
        await patchProduct(P.id, { url: r.product.url || url, urlBad: "", imagePool: [], clipImages: undefined });
        r.product.fixedUrl = true;
      }
      return r;
    }
    wrong.push(`${url === P.link ? "ลิงก์ Affiliate" : "ลิงก์หน้าสินค้า"} เปิดได้ "${r.product.title.slice(0, 60)}"`);
    if (url === P.url) await patchProduct(P.id, { urlBad: r.product.title.slice(0, 80) });
  }
  if (wrong.length) return { error: `⚠️ หน้าที่เปิดได้ไม่ใช่สินค้านี้ — ${wrong.join(" และ ")} — ไม่ได้ใช้ราคา/รูปจากหน้านั้น. แก้: ลบสินค้านี้ในคลัง แล้วค้นเพิ่มใหม่จากหน้า Affiliate (🔎 ในแผง)${wrong.some(w => w.startsWith("ลิงก์ Affiliate")) ? " และกด 🔗 สร้างลิงก์ใหม่" : ""}`, wrongPage: true };
  return { error: "สินค้านี้ไม่มีลิงก์หน้าสินค้า (มาจากหน้า Affiliate) — เพิ่มรูปจากเครื่องแทน หรือค้นเพิ่มใหม่จากหน้า Affiliate (🔎 ในแผง)" };
}
// Open the product page, collect its photos, then auto-pick (or let the user tick)
async function grabMore() {
  if (!/^https?:/.test(P.url || "") && !/^https?:/.test(P.link || "")) return { error: "สินค้านี้ไม่มีลิงก์หน้าสินค้า (มาจากหน้า Affiliate) — เพิ่มรูปจากเครื่องแทน หรือค้นเพิ่มใหม่จากหน้า Affiliate (🔎 ในแผง)" };
  const r = await readProductPage();
  const got = r?.product?.allImages || r?.product?.images || [];
  if (r?.error || !got.length) return { error: r?.error || "ไม่เจอรูปในหน้าสินค้า" };
  const mp = mergePrice(r.product);
  await patchProduct(P.id, { imagePool: [...new Set([...(P.imagePool || []), ...got])].slice(0, 30), desc: P.desc || r.product.desc || "",
    price: mp.price, priceMax: mp.priceMax, variants: r.product.infoOk === false ? (P.variants ?? null) : (r.product.variants || []), promo: r.product.promo || {} });
  priceWarn = mp.note ? { id: P.id, text: mp.note } : priceWarn;
  renderPriceInfo();
  const have = new Set(media.map(m => m.src));
  const add = got.filter(u => !have.has(u) && !have.has(hiRes(u)));
  const bmps = await Promise.all(add.map(fetchBitmap));
  const { W, H } = dims();
  let n = 0;
  bmps.forEach((bmp, i) => {
    if (!bmp || bmp.width < 150) return;
    media.push({ src: add[i], kind: "img", bmp, on: false, bg: makeBg(bmp, W, H) }); n++;
  });
  if (imgMode() === "auto") return { added: n, ...(await pickSameAsCover(true)) };
  renderImgs();
  await saveSelection();
  return { added: n };
}
$("moreImgs").addEventListener("click", async () => {
  if (!P) return;
  $("moreImgs").disabled = true;
  msg("กำลังเปิดหน้าสินค้าเพื่อดึงรูป…");
  const r = await grabMore();
  $("moreImgs").disabled = false;
  if (r.error) return msg(r.error, "err");
  msg(imgMode() === "auto"
    ? `ดึงมา ${r.added} รูป → เลือกเฉพาะสินค้าเดียวกับปก ${r.picked} รูป (${r.how}) — ไม่ถูกใจ เปลี่ยนเป็นโหมด "ติ๊กเลือกเอง" แล้วกด 📥 ใหม่`
    : `ดึงมา ${r.added} รูป — คลิกรูปที่ต้องการให้ขึ้น ✓`, "ok");
});
// remember image settings
(async () => {
  const { settings = {} } = await chrome.storage.local.get("settings");
  if (settings.clipImgMode) $("imgMode").value = settings.clipImgMode;
  if (settings.clipImgCount) $("imgCount").value = settings.clipImgCount;
})();
for (const id of ["imgMode", "imgCount"]) $(id).addEventListener("change", async () => {
  const { settings = {} } = await chrome.storage.local.get("settings");
  await chrome.storage.local.set({ settings: { ...settings, clipImgMode: $("imgMode").value, clipImgCount: +$("imgCount").value } });
  if (id === "imgMode" && P) await loadMedia(P);   // manual mode shows every grabbed photo again
});

// ---------- 🧑 presenter clips made in Google Flow (kept per product in IndexedDB "autopost-flow") ----------
let flowVids = [];   // [{id, name, el, src, on, full}] of the current product
let flowPrompts = [];
async function videoEl(blob) {
  const el = document.createElement("video");
  el.src = URL.createObjectURL(blob); el.muted = true; el.playsInline = true; el.loop = true; el.preload = "auto";
  await new Promise(r => { el.onloadeddata = r; el.onerror = r; setTimeout(r, 8000); });
  return el.videoWidth ? el : null;
}
let flowLoadSeq = 0;
async function loadFlowVids(pid) {
  const seq = ++flowLoadSeq;    // two loads at once (flowReady + the button) must not add the clips twice
  const all = ((await flowTx("readonly", st => st.getAll()).catch(() => [])) || []).filter(r => r.pid === pid).sort((a, b) => a.at - b.at);
  const out = [];
  for (const r of all) {
    const el = await videoEl(r.blob);
    if (el) out.push({ id: r.id, name: r.name, who: r.who || "", el, src: el.src, on: r.on !== false, full: el.videoHeight >= el.videoWidth, kind: "video", flow: true });
  }
  if (seq !== flowLoadSeq) { out.forEach(v => URL.revokeObjectURL(v.src)); return; }
  for (const v of flowVids) URL.revokeObjectURL(v.src);
  flowVids = out;
  renderFlow();
}
function renderFlow() {
  $("flowList").innerHTML = flowVids.map((v, i) => `<span class="song ${v.on ? "" : "off"}" data-i="${i}"><span class="t" title="คลิกเพื่อเปิด/ปิดการใช้คลิปนี้">${v.on ? "✅" : "⬜"} ${v.who === "woman" ? "👩" : v.who === "man" ? "👨" : "🧑"} ${esc(v.name.slice(0, 28))}${v.full ? "" : " ⚠️แนวนอน"} (${v.el.duration ? v.el.duration.toFixed(0) + " วิ" : ""})</span><button class="x" data-del="${i}" title="ลบคลิปนี้">✕</button></span>`).join("")
    || `<span class="muted small">ยังไม่มีคลิปคนสำหรับสินค้านี้</span>`;
  $("flowPrompts").innerHTML = flowPrompts.map((x, i) => `<div class="fp"><div class="row between"><b class="small">${i + 1}. ${esc(x.name)}</b><span><button class="sm" data-send="${i}">🚀 ส่งอันนี้ไป Flow</button> <button class="sm" data-copy="${i}">📋 คัดลอก</button></span></div><textarea data-p="${i}">${esc(x.prompt)}</textarea></div>`).join("");
  drawFrame(0.6);
}
async function addFlowFiles(files) {
  if (!P) return;
  let n = 0, bad = 0;
  for (const f of files) {
    if (!f.type.startsWith("video/")) { bad++; continue; }
    const el = await videoEl(f);
    if (!el) { bad++; continue; }
    URL.revokeObjectURL(el.src);
    await flowPut({ id: "f" + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), pid: P.id, name: f.name, blob: f, on: true, at: Date.now() });
    n++;
  }
  await loadFlowVids(P.id);
  const land = flowVids.some(v => !v.full);
  msg(n ? `ใส่คลิปคนแล้ว ${n} คลิป — กด ▶️ ดูตัวอย่าง${land ? " • ⚠️ มีคลิปแนวนอน จะถูกครอปเป็นกรอบสี่เหลี่ยม (ใน Flow ตั้ง 9:16 จะเต็มจอ)" : ""}${bad ? ` • ข้ามไฟล์ที่ไม่ใช่วิดีโอ ${bad} ไฟล์` : ""}` : "ไม่มีไฟล์วิดีโอที่ใช้ได้", n ? "ok" : "err");
}
$("flowFile").addEventListener("change", async (e) => { await addFlowFiles([...e.target.files]); e.target.value = ""; });
$("flowCard").addEventListener("dragover", (e) => { e.preventDefault(); $("flowCard").classList.add("drop"); });
$("flowCard").addEventListener("dragleave", () => $("flowCard").classList.remove("drop"));
$("flowCard").addEventListener("drop", (e) => { e.preventDefault(); $("flowCard").classList.remove("drop"); addFlowFiles([...e.dataTransfer.files]); });
$("flowList").addEventListener("click", async (e) => {
  const d = e.target.closest("[data-del]"), t = e.target.closest("[data-i]");
  if (d) {
    const v = flowVids[+d.dataset.del];
    if (!confirm(`ลบคลิปคน "${v.name}" ออกจากสินค้านี้?`)) return;
    await flowTx("readwrite", st => st.delete(v.id));
    return loadFlowVids(P.id);
  }
  if (!t) return;
  const v = flowVids[+t.dataset.i];
  v.on = !v.on;
  const rec = await flowTx("readonly", st => st.get(v.id));
  if (rec) await flowTx("readwrite", st => st.put({ ...rec, on: v.on }));
  renderFlow();
});
$("flowPrompts").addEventListener("click", async (e) => {
  const sd = e.target.closest("[data-send]");
  if (sd) return flowRunUI(flowPrompts[+sd.dataset.send].prompt);
  const b = e.target.closest("[data-copy]");
  if (!b) return;
  const ta = $("flowPrompts").querySelector(`[data-p="${b.dataset.copy}"]`);
  await navigator.clipboard.writeText(ta.value).then(() => { b.textContent = "✅ คัดลอกแล้ว"; setTimeout(() => b.textContent = "📋 คัดลอก", 1500); })
    .catch(() => { ta.select(); msg("คัดลอกอัตโนมัติไม่ได้ — กด Cmd+C เอง", "err"); });
});
$("flowPrompts").addEventListener("input", (e) => { const i = e.target.dataset.p; if (i != null) flowPrompts[+i].prompt = e.target.value; });
$("flowWrite").addEventListener("click", async () => {
  if (!P) return;
  $("flowWrite").disabled = true; msg("✍️ AI กำลังเขียนคำสั่งสำหรับ Google Flow…");
  const r = await writeFlowPrompts(P, { who: $("flowWho").value });
  $("flowWrite").disabled = false;
  flowPrompts = r.error ? templateFlowPrompts(P, $("flowWho").value) : r.prompts;
  renderFlow();
  msg(r.error ? `ใช้คำสั่งแม่แบบแทน (AI ใช้ไม่ได้: ${r.error})` : "ได้คำสั่งแล้ว กด 📋 คัดลอก แล้วไปวางใน Google Flow (แก้ข้อความได้)", r.error ? "err" : "ok");
});
$("flowCover").addEventListener("click", async () => {
  const cover = media.find(m => m.kind === "img" && m.on) || media.find(m => m.kind === "img");
  if (!P || !cover) return msg("ไม่มีรูปปก — กด 📥 ดึงรูปจากหน้าสินค้าก่อน", "err");
  const b = cover.bmp, r = Math.min(1, 1536 / Math.max(b.width, b.height));
  const c = new OffscreenCanvas(Math.round(b.width * r), Math.round(b.height * r));
  c.getContext("2d").drawImage(b, 0, 0, c.width, c.height);
  const blob = await c.convertToBlob({ type: "image/png" });
  const url = URL.createObjectURL(blob);
  let copied = false;
  try { await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]); copied = true; } catch (e) {}
  try {
    const f = await saveFile(url, `AutoPostClips/flow/${safeName(P.title)}.png`, `AutoPostClips/flow/cover-${P.id}.png`);
    msg(`💾 บันทึกรูปปกแล้ว: Downloads/${f}${copied ? " (คัดลอกรูปไว้แล้วด้วย วาง Cmd+V ใน Flow ได้)" : ""}`, "ok");
  } catch (e) { msg("บันทึกรูปไม่ได้: " + e.message, "err"); }
  setTimeout(() => URL.revokeObjectURL(url), 60e3);
});
// 🚀 auto: prompt → Flow tab (flow-auto.js drives it) → the video comes back through background "flowReady"
const flowWaiters = new Map();
chrome.runtime.onMessage.addListener((m) => {
  if (m?.cmd !== "flowReady") return;
  flowWaiters.get(m.jobId)?.(m);
  flowWaiters.delete(m.jobId);
  if (!m.error && P?.id === m.pid) loadFlowVids(P.id);
});
// 🎯 accuracy: AI reads all photos + details (productBrief) → crops ONLY the product out of the clearest photos
// (promo photos also show the drill/battery/box/text, which Veo blends into the product) → clean references + facts
let flowBrief = null, flowRefs = [];
// faces: [[ymin,xmin,ymax,xmax] 0-1000] painted white (padded) — Flow blocks references showing real people ("prominent person")
function cropRef(bmp, box, faces = []) {
  if (faces.length) {
    const m = document.createElement("canvas"); m.width = bmp.width; m.height = bmp.height;
    const mx = m.getContext("2d"); mx.drawImage(bmp, 0, 0); mx.fillStyle = "#fff";
    for (const f of faces) {
      const [fy0, fx0, fy1, fx1] = f.map(n => Math.min(1000, Math.max(0, n)) / 1000), ph = (fy1 - fy0) * 0.35, pw = (fx1 - fx0) * 0.35;
      mx.fillRect((fx0 - pw) * m.width, (fy0 - ph) * m.height, (fx1 - fx0 + 2 * pw) * m.width, (fy1 - fy0 + 2 * ph) * m.height);
    }
    bmp = m;
  }
  let [y0, x0, y1, x1] = box.map(n => Math.min(1000, Math.max(0, n)) / 1000);
  if (y1 - y0 < 0.08 || x1 - x0 < 0.08) return null;
  const pad = 0.06, w = bmp.width, h = bmp.height;
  x0 = Math.max(0, x0 - pad); y0 = Math.max(0, y0 - pad); x1 = Math.min(1, x1 + pad); y1 = Math.min(1, y1 + pad);
  const sw = (x1 - x0) * w, sh = (y1 - y0) * h, side = Math.max(sw, sh), sc = Math.min(1, 1024 / side);
  const c = document.createElement("canvas"); c.width = c.height = Math.round(side * sc);
  const x = c.getContext("2d"); x.fillStyle = "#fff"; x.fillRect(0, 0, c.width, c.height);
  x.drawImage(bmp, x0 * w, y0 * h, sw, sh, (c.width - sw * sc) / 2, (c.height - sh * sc) / 2, sw * sc, sh * sc);
  return c.toDataURL("image/jpeg", 0.92);
}
async function prepFlowRefs() {
  // more angles + the shop's details (size, material) make Flow's product closer to the real one
  if ((!P.desc || media.filter(m => m.kind === "img").length < 3) && !(P.imagePool || []).length && /^https?:/.test(P.url || P.link || "")) {
    msg("🧑 กำลังดึงรูปเพิ่ม + รายละเอียดสินค้าจากหน้า Shopee…"); await grabMore().catch(() => {});
  }
  const imgs = media.filter(m => m.kind === "img").sort((a, b) => b.on - a.on).slice(0, 6);
  if (!imgs.length) return { error: "ไม่มีรูปสินค้า" };
  msg("🧑 AI กำลังดูรูปสินค้าทุกรูป + รายละเอียด เพื่อให้ Flow ทำสินค้าให้เหมือนจริง…");
  const b64 = await Promise.all(imgs.map(m => thumbB64(m.bmp, 512)));
  const br = await productBrief(P, b64.map(b => ({ b64: b })));
  if (br.error) return br;
  const order = br.best.length ? br.best : [0];
  const refs = [];
  for (const i of order) {
    const f = br.faces?.[i] || [];
    const ref = br.boxes[i] ? cropRef(imgs[i].bmp, br.boxes[i], f) : null;
    refs.push(ref || cropRef(imgs[i].bmp, [0, 0, 1000, 1000], f));
  }
  flowBrief = br; flowRefs = refs.filter(Boolean);
  await patchProduct(P.id, { flowBrief: br });
  renderFlowRefs();
  return { brief: br, refs: flowRefs, b64: flowRefs.map(u => u.split(",")[1]) };
}
function renderFlowRefs() {
  $("flowRefs").innerHTML = flowBrief ? `<div class="muted small">🎯 AI เข้าใจว่าสินค้าคือ: ${esc(flowBrief.th || flowBrief.what)}${!flowBrief.th && flowBrief.not ? `<br>🚫 ไม่ใช่สินค้า: ${esc(flowBrief.not)}` : ""} • รูปอ้างอิงที่ตัดส่งให้ Flow:</div><div class="imgs">${flowRefs.map(u => `<div class="im"><img src="${u}"></div>`).join("")}</div>` : "";
}
async function flowMake(prompt, closeAfter) {
  let who = $("flowWho").value;
  const pr = await prepFlowRefs();
  if (pr.error) msg("⚠️ AI ตัดรูปสินค้าไม่ได้ (" + pr.error + ") — ใช้รูปที่ติ๊กไว้แทน", "err");
  if (pr.brief?.kids) who = "hands";        // children's products: no presenter, never a child (Flow blocks it)
  if (!prompt) {
    const r = await writeFlowPrompts(P, { who, brief: pr.brief, images: pr.b64 });
    flowPrompts = r.error ? templateFlowPrompts(P, who, pr.brief) : r.prompts;
    renderFlow();
    prompt = flowPrompts[0].prompt;
  } else if (pr.brief && !prompt.includes("The product is ONLY")) prompt += " " + briefLines(pr.brief);
  const photos = media.filter(m => m.kind === "img" && m.on && /^(https?:|data:image\/)/.test(m.src)).map(m => m.src);
  const imgs = (pr.refs?.length ? pr.refs : photos.length ? photos : (P.images || [])).slice(0, $("flowMode").value === "frames" ? 1 : 3);
  // where: Flow (free 50 credits/day) → Kling AI when Flow says the credits are gone (remembered for the day)
  const svcPref = $("flowSvc").value, today = new Date().toDateString();
  const { flowOutDay } = await chrome.storage.local.get("flowOutDay");
  let svc = svcPref === "kling" || (svcPref === "auto" && flowOutDay === today) ? "kling" : "flow";
  const NAME = { flow: "Google Flow", kling: "Kling AI" };
  const go = async (images, text) => {
    const r = await send({ cmd: "flowSend", svc, pid: P.id, title: P.title, who, prompt: text, images, noImages: !images.length, mode: $("flowMode").value, model: $("flowModel").value, autoGenerate: $("flowGo").checked, kq: $("klingQ").value, closeAfter });
    if (!r?.ok) return { error: r?.error || "ส่งงานไป " + NAME[svc] + " ไม่ได้" };
    const mins = svc === "kling" ? 50 : 16;   // Kling's free queue is slow
    return new Promise((resolve) => {
      const t = setTimeout(() => { flowWaiters.delete(r.jobId); resolve({ error: `รอคลิปจาก ${NAME[svc]} เกิน ${mins - 1} นาที` }); }, mins * 60e3);
      flowWaiters.set(r.jobId, (m) => { clearTimeout(t); resolve(m); });
    });
  };
  msg(`🚀 กำลังส่งงานไป ${NAME[svc]}… ดูความคืบหน้าในกล่องมุมล่างซ้ายของแท็บนั้น`);
  let res = await go(imgs, prompt);
  if (/\[credits\]/.test(res.error || "") && svc === "flow") {
    await chrome.storage.local.set({ flowOutDay: today });
    if (svcPref === "auto") {
      msg("🔁 เครดิต Google Flow วันนี้หมดแล้ว — ไปทำต่อที่ Kling AI ให้…");
      svc = "kling";
      res = await go(imgs, prompt);
    }
  }
  // "blocked because it may include a prominent person" (real faces left in the photos) → once more from words only
  if (/\[person\]/.test(res.error || "")) {
    msg("🧑 Flow ไม่รับรูปที่มีหน้าคน — ลองใหม่แบบไม่ใส่รูป (ใช้คำบรรยายสินค้าแทน)…");
    res = await go([], prompt.replace(/The product must look exactly like the reference image[^.]*\./, "Show the product exactly as described.") +
      " Do not show any person's face; show the item on its own or held by hands only.");
  }
  if (res.error) res.error = res.error.replace(/^\[\w+\] /, "");
  return res;
}
async function flowRunUI(prompt) {
  if (!P) return;
  $("flowRun").disabled = true;
  const r = await flowMake(prompt, false);
  $("flowRun").disabled = false;
  if (r.error) return msg("🧑 Flow: " + r.error, "err");
  await loadFlowVids(P.id);
  msg("✅ ได้คลิปคนจาก Flow แล้ว — ดูให้ดีว่าสินค้าหน้าตาเหมือนจริง แล้วกด ▶️ ดูตัวอย่าง / 🎬 สร้างคลิป", "ok");
}
$("flowRun").addEventListener("click", () => flowRunUI(""));
$("flowOpen").addEventListener("click", () => window.open("https://flow.google.com/", "_blank"));

// ---------- script editor ----------
function renderScript() {
  $("hook").value = S.hook;
  $("cta").value = S.cta;
  $("caption").value = S.caption;
  $("scenes").innerHTML = S.scenes.map((s, i) => `<div class="scene" data-i="${i}">
    <div class="n">${i + 1}</div>
    <div class="f"><input data-k="text" value="${esc(s.text)}" placeholder="ข้อความขึ้นจอ (สั้นๆ)">
      <textarea data-k="say" placeholder="บทพากย์">${esc(s.say)}</textarea></div>
    <button class="sm ghost" data-del title="ลบฉาก">✕</button></div>`).join("");
  drawFrame(0.6);
}
$("scenes").addEventListener("input", (e) => {
  const k = e.target.dataset.k, i = +e.target.closest("[data-i]").dataset.i;
  if (k) S.scenes[i][k] = e.target.value;
  drawFrame(0.6);
});
$("scenes").addEventListener("click", (e) => {
  if (!e.target.closest("[data-del]")) return;
  S.scenes.splice(+e.target.closest("[data-i]").dataset.i, 1);
  renderScript();
});
$("addScene").addEventListener("click", () => { S.scenes.push({ text: "", say: "" }); renderScript(); });
for (const k of ["hook", "cta", "caption"]) $(k).addEventListener("input", () => { S[k] = $(k).value; drawFrame(0.6); });

// ---------- 💰 price / options / promo ----------
const promoOpts = () => ({ on: $("promoOn").checked, text: $("promoText").value.trim() });
const PRICE_VER = 2;    // bump when the page reading changes so stored products are re-read once
let priceWarn = null;   // {id, text}: a background price read that was not saved (too far from the known price)
function renderPriceInfo() {
  if (!P) { $("priceInfo").textContent = ""; return; }
  const f = priceFacts(P);
  const parts = [];
  if (f.lo) parts.push("💰 " + (f.from ? "เริ่มต้น " : "") + f.short + (f.hi ? " – ฿" + fmtBaht(f.hi) : ""));
  if (f.variants?.length) parts.push(f.variants.length + " ตัวเลือก");
  if (f.bareOpt) parts.push(`ราคาเริ่มต้น = "${f.bareOpt}" (ไม่รวมแบต/ที่ชาร์จ)`);
  if (!f.variants) parts.push(/^https?:/.test(P.url || "") ? "ยังไม่ได้เช็กตัวเลือก — คลิปจะพูดว่า \"เริ่มต้น\"" : "ไม่รู้ตัวเลือก — คลิปจะพูดว่า \"เริ่มต้น\"");
  if (P.promo?.freeShip) parts.push("🚚 ส่งฟรี");
  if (P.promo?.codes?.length) parts.push("🎟️ " + P.promo.codes.join(", "));
  if (priceWarn?.id === P.id) parts.push("⚠️ " + priceWarn.text.replace(/^⚠️\s*/, ""));
  $("priceInfo").textContent = parts.join(" • ");
}
// Merge a price read in a background tab into the product. A background read can be wrong (a preselected
// dearer option, a voucher, some other ฿ on the page), so a known price only moves when the new one is close
// (±40%); a far-off read is reported, not saved. The ✏️ button is for real big price changes.
function mergePrice(g) {
  const codeAmt = (g.promo?.codes || []).map(c => (c.match(/[฿]\s?([\d,]+)/) || [])[1]?.replace(/,/g, ""));
  const old = +P.price || 0, lo = +g.price || 0, hi = +g.priceMax || 0;
  const oldOk = old > 0 && !codeAmt.includes(String(old));
  const newOk = lo > 0 && !g.priceSuspect && g.infoOk !== false && !codeAmt.includes(String(lo));
  if (g.infoOk === false && oldOk) return { price: P.price, priceMax: P.priceMax || "", note: "หน้าสินค้ายังโหลดส่วนราคา/ตัวเลือกไม่ครบ — ใช้ราคาเดิม (กด 🔄 เช็กราคา ลองใหม่ได้)" };
  if ((!oldOk || g.fixedUrl) && newOk) return { price: String(lo), priceMax: hi > lo ? String(hi) : "" };
  if (!oldOk) return newOk ? { price: String(lo), priceMax: hi > lo ? String(hi) : "" } : { price: P.price || "", priceMax: P.priceMax || "" };
  if (newOk && Math.abs(lo - old) <= old * 0.4) return { price: String(lo), priceMax: hi > lo ? String(hi) : "" };
  const max = g.priceProbed && Math.max(hi, lo) > old ? String(Math.max(hi, lo)) : (P.priceMax || "");
  return { price: P.price, priceMax: max, note: `อ่านราคาจากหน้าสินค้าได้ ฿${fmtBaht(lo || 0)}${g.priceDebug ? ` (ld ${g.priceDebug.ld || "-"} / จอ ${g.priceDebug.shown || "-"})` : ""} ต่างจากเดิม ฿${fmtBaht(old)} มาก — ใช้ราคาเดิม ถ้าราคาเปลี่ยนจริงกด ✏️ แก้ราคา` };
}
// read price range / options / promo from the product page (background tab), once per product
async function checkPrice(force) {
  if (!P || !/^https?:/.test(P.url || P.link || "") || (!force && Array.isArray(P.variants))) return {};
  const r = await readProductPage();
  if (r?.error || !r?.product) {
    if (r?.wrongPage) { priceWarn = { id: P.id, text: r.error }; renderPriceInfo(); }
    return { error: r?.error || "อ่านหน้าสินค้าไม่ได้" };
  }
  const g = r.product;
  const { price, priceMax, note } = mergePrice(g);
  if (g.infoOk !== false && !r.error) await patchProduct(P.id, { priceVer: PRICE_VER });
  priceWarn = note ? { id: P.id, text: note } : null;
  await patchProduct(P.id, { price, priceMax, variants: g.infoOk === false ? (P.variants ?? null) : (g.variants || []), promo: g.promo || {},
    imagePool: [...new Set([...(P.imagePool || []), ...(g.allImages || g.images || [])])].slice(0, 30), desc: P.desc || g.desc || "" });
  renderPriceInfo();
  fillSelect(); $("prod").value = P.id;
  drawFrame(0.6);
  return { ok: true, note };
}
// type the right price by hand ("39" or "39-129") when the page shows something else
$("editPrice").addEventListener("click", async () => {
  if (!P) return;
  const cur = P.price ? P.price + (P.priceMax ? "-" + P.priceMax : "") : "";
  const v = prompt("ราคาที่ถูกต้อง (บาท) — ราคาเดียวพิมพ์ 39, มีหลายตัวเลือกพิมพ์ 39-129", cur);
  if (v == null) return;
  const m = v.replace(/[,฿\s]/g, "").match(/^(\d+(?:\.\d+)?)(?:[-–~](\d+(?:\.\d+)?))?$/);
  if (!m) return msg("พิมพ์เป็นตัวเลข เช่น 39 หรือ 39-129", "err");
  const hi = m[2] && +m[2] > +m[1] ? m[2] : "";
  priceWarn = null;
  await patchProduct(P.id, { price: m[1], priceMax: hi, ...(hi && !(P.variants || []).length ? { variants: ["หลายแบบ"] } : {}) });
  renderPriceInfo(); fillSelect(); $("prod").value = P.id; drawFrame(0.6);
  msg("แก้ราคาแล้ว — กด ✨ ให้ AI เขียนสคริปต์ใหม่ หรือ 📝 แม่แบบ (สคริปต์เดิมยังพูดราคาเก่า)", "ok");
});
$("chkPrice").addEventListener("click", async () => {
  if (!P) return;
  if (!/^https?:/.test(P.url || "")) return msg("สินค้านี้ไม่มีลิงก์หน้าสินค้า (มาจากหน้า Affiliate) — ค้นเพิ่มใหม่จากหน้า Affiliate (🔎 ในแผง) หรือกด ✏️ ใส่ราคาเอง", "err");
  $("chkPrice").disabled = true; msg("กำลังเปิดหน้าสินค้าเบื้องหลังเพื่ออ่านราคา/ตัวเลือก/โปร…");
  const r = await checkPrice(true);
  $("chkPrice").disabled = false;
  r.error ? msg(r.error, "err") : msg(`อัปเดตแล้ว: ${$("priceInfo").textContent} — ถ้าราคายังไม่ตรงหน้า Shopee กด ✏️ แก้ราคา แล้วกด ✨ ให้ AI เขียนสคริปต์ใหม่ (สคริปต์เดิมยังพูดราคาเก่า)`, "ok");
});

async function aiScript() {
  // price equal to a voucher amount ("ลด ฿5") = read wrong by an older version → read the page again
  const voucherPrice = (P.promo?.codes || []).some(c => (c.match(/[฿]\s?([\d,]+)/) || [])[1]?.replace(/,/g, "") === String(+P.price));
  // PRICE_VER: products read before the price fixes of 0.9.9 are re-read once (their options/price may be wrong)
  if (/^https?:/.test(P.url || P.link || "") && (!Array.isArray(P.variants) || voucherPrice || P.priceVer !== PRICE_VER)) {
    msg("กำลังเช็กราคาและตัวเลือกจากหน้าสินค้า (กันพูดราคาผิด)…");
    await checkPrice(true);
  }
  const r = await writeClipScript(P, { promo: promoOpts(), tone: $("tone").value, seconds: +$("secs").value, extra: $("extra").value.trim(), presenter: flowVids.some(v => v.on), gender: speakerGender(), scenes: +$("secs").value >= 40 ? 7 : +$("secs").value <= 15 ? 4 : 5 });
  if (r.error) return r;
  S = r.script;
  renderScript();
  await patchProduct(P.id, { clipScript: S });
  return r;
}
$("aiScript").addEventListener("click", async () => {
  if (!P) return;
  $("aiScript").disabled = true; msg("AI กำลังเขียนสคริปต์…");
  const r = await aiScript();
  $("aiScript").disabled = false;
  r.error ? msg(r.error, "err") : msg("ได้สคริปต์แล้ว แก้ไขได้ตามใจ แล้วกด ▶️ ดูตัวอย่าง", "ok");
});
$("tplScript").addEventListener("click", () => { if (P) { S = templateClipScript(P, { promo: promoOpts() }); renderScript(); } });

// ---------- voice + music ----------
$("voice").innerHTML = `<option value="random">🎲 สุ่มเสียงทุกคลิป</option>` +
  Object.entries(TTS_VOICES).map(([k, v]) => `<option value="${k}">${v} (${k})</option>`).join("");
// pick at random, avoiding the one used for the previous clip when there is a choice
const randOf = (arr, not) => { const c = arr.length > 1 ? arr.filter(x => x !== not) : arr; return c[Math.floor(Math.random() * c.length)]; };
// the 🧑 presenter in the clip decides the voice's gender (a woman on screen with a man's voice looks fake)
const presenterGender = () => { const v = flowVids.find(x => x.on); if (!v) return ""; const w = v.who || $("flowWho").value; return w === "woman" || w === "man" ? w : ""; };
function voiceChoice() {
  let voice = $("voice").value, style = $("vstyle").value;
  const g = presenterGender();
  if (g && (voice === "random" || voiceGender(voice) !== g)) {
    const ok = Object.keys(TTS_VOICES).filter(v => voiceGender(v) === g);
    voice = voiceGender(pick.voice) === g ? pick.voice : (pick.voice = randOf(ok, lastPick.voice));
  }
  if (voice === "random") voice = pick.voice ||= randOf(Object.keys(TTS_VOICES), lastPick.voice);
  if (style === "random") style = pick.style ||= randOf([...$("vstyle").options].map(o => o.value).filter(x => x !== "random"), lastPick.style);
  return { voice, style };
}
function newPicks() { lastPick = { ...lastPick, ...pick }; pick = {}; }

// music list (kept in this browser, so songs are added once)
function musicDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open("autopost-music", 1);
    req.onupgradeneeded = () => req.result.createObjectStore("songs", { keyPath: "id" });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function musicTx(mode, fn) {
  const db = await musicDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("songs", mode);
    const out = fn(tx.objectStore("songs"));
    tx.oncomplete = () => { db.close(); resolve(out?.result); };
    tx.onerror = () => { db.close(); reject(tx.error); };
  });
}
async function renderMusic() {
  const all = (await musicTx("readonly", s => s.getAll())) || [];
  songs = all.sort((a, b) => a.at - b.at).map(s => ({ id: s.id, name: s.name }));
  const sel = $("musicSel"), cur = sel.value;
  sel.innerHTML = `<option value="">ไม่ใส่เพลง</option><option value="random">🎲 สุ่มจากรายการเพลง (${songs.length})</option>` +
    songs.map(s => `<option value="${esc(s.id)}">🎵 ${esc(s.name)}</option>`).join("");
  sel.value = [...sel.options].some(o => o.value === cur) ? cur : "";
  $("musicList").innerHTML = songs.length
    ? songs.map(s => `<span class="song">🎵 ${esc(s.name)} <button class="x" data-del="${esc(s.id)}" title="ลบเพลงนี้ออกจากรายการ">✕</button></span>`).join("")
    : `<span class="muted small">ยังไม่มีเพลงในรายการ — กด ➕ เพิ่มเพลง (เลือกหลายไฟล์พร้อมกันได้)</span>`;
}
$("music").addEventListener("change", async (e) => {
  const files = [...e.target.files];
  e.target.value = "";
  if (!files.length) return;
  let ok = 0, bad = [], lastId = "";
  for (const f of files) {
    try {
      await getAC().decodeAudioData(await f.arrayBuffer());          // make sure the browser can play it
      lastId = "m" + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
      await musicTx("readwrite", s => s.put({ id: lastId, name: f.name.replace(/\.[^.]+$/, ""), blob: f, at: Date.now() + ok }));
      ok++;
    } catch (err) { bad.push(f.name); }
  }
  await renderMusic();
  if (ok) {
    $("musicSel").value = ok > 1 || songs.length > 1 && $("musicSel").value === "random" ? "random" : lastId;
    $("musicSel").dispatchEvent(new Event("change"));
  }
  $("musicName").textContent = (ok ? `เพิ่ม ${ok} เพลงแล้ว` : "") + (bad.length ? ` • เปิดไฟล์นี้ไม่ได้: ${bad.join(", ")}` : "");
});
$("musicList").addEventListener("click", async (e) => {
  const id = e.target.dataset?.del;
  if (!id) return;
  const s = songs.find(x => x.id === id);
  if (!confirm(`ลบเพลง "${s?.name || ""}" ออกจากรายการ?`)) return;
  await musicTx("readwrite", st => st.delete(id));
  musicDecoded.delete(id);
  if (pick.music === id) delete pick.music;
  await renderMusic();
  $("musicSel").dispatchEvent(new Event("change"));
});
$("musicSel").addEventListener("change", () => { delete pick.music; });
// → {buf, name} of the song for this clip, or null
async function getMusic() {
  const sel = $("musicSel").value;
  if (!sel) return null;
  let id = sel;
  if (sel === "random") {
    if (!songs.length) return null;
    const ids = songs.map(s => s.id);
    id = pick.music && ids.includes(pick.music) ? pick.music : (pick.music = randOf(ids, lastPick.music));
  }
  const name = songs.find(s => s.id === id)?.name || "";
  if (!musicDecoded.has(id)) {
    const rec = await musicTx("readonly", s => s.get(id));
    if (!rec) return null;
    musicDecoded.set(id, await getAC().decodeAudioData(await rec.blob.arrayBuffer()));
  }
  return { buf: musicDecoded.get(id), name };
}
const sayText = () => S.scenes.map(s => s.say.trim()).filter(Boolean).join(" … ");
async function getVoice() {
  if (!$("voiceOn").checked) return { buf: null };
  const text = sayText();
  if (!text) return { buf: null };
  const { voice, style } = voiceChoice();
  const prov = $("ttsProv").value;
  const key = [text, voice, style, prov].join("|");
  if (voiceCache.key === key) return { buf: voiceCache.buf, label: voiceCache.label, notes: [] };
  const r = await speakText(text, voice, style, prov);
  if (r.error) return r;
  const a = getAC();
  let buf;
  if (r.encoded) buf = await a.decodeAudioData(r.encoded);
  else {
    buf = a.createBuffer(1, r.pcm.length, r.rate);
    const ch = buf.getChannelData(0);
    for (let i = 0; i < r.pcm.length; i++) ch[i] = r.pcm[i] / 32768;
  }
  voiceCache = { key, buf, label: r.label };
  return { buf, label: r.label, notes: r.notes || [] };
}

// ---------- timeline ----------
const glen = (s) => [...String(s || "")].length;
const END = 2.6;
function timeline(voiceDur) {
  const sc = S.scenes.length ? S.scenes : [{ text: P?.title?.slice(0, 26) || "", say: "" }];
  let durs;
  if (voiceDur) {
    const lens = sc.map(s => Math.max(glen(s.say), 6));
    const tot = lens.reduce((a, b) => a + b, 0);
    durs = lens.map(l => Math.max(1.6, voiceDur * l / tot));
    const scale = (voiceDur + 0.4) / durs.reduce((a, b) => a + b, 0);
    durs = durs.map(d => d * Math.max(scale, 1));
  } else {
    durs = sc.map(s => Math.min(4, Math.max(2.3, 1.6 + glen(s.text) * 0.06)));
  }
  const out = [];
  let t = 0;
  sc.forEach((s, i) => { out.push({ ...s, i, t0: t, t1: t + durs[i] }); t += durs[i]; });
  out.push({ end: true, i: sc.length, t0: t, t1: t + END });
  return { scenes: out, total: t + END };
}

// ---------- drawing ----------
const cv = $("cv");
const cx = cv.getContext("2d");
function dims() { const W = +$("res").value || 720; return { W, H: Math.round(W * 16 / 9) }; }
function setSize() {
  const { W, H } = dims();
  if (cv.width !== W) { cv.width = W; cv.height = H; prepBgs(); }
}
$("res").addEventListener("change", () => { setSize(); drawFrame(0.6); });
for (const id of ["theme", "fontSel", "stickerSel", "boxSel", "showPrice", "showSold", "flowPlace"]) $(id).addEventListener("change", () => drawFrame(0.6));
$("lookNew").addEventListener("click", () => { lastPick.look = { ...lastPick.look, ...pick.look }; delete pick.look; drawFrame(0.6); });
fontsReady.then(() => { try { drawFrame(0.6); } catch (e) {} });

function srcSize(src) { return src.videoWidth ? [src.videoWidth, src.videoHeight] : [src.width, src.height]; }
function drawCover(x, src, dx, dy, dw, dh, scale, pan) {
  const [sw, sh] = srcSize(src);
  if (!sw) return;
  const r = Math.max(dw / sw, dh / sh) * scale;
  const w = sw * r, h = sh * r;
  x.drawImage(src, dx + (dw - w) / 2 + pan * (w - dw) / 2, dy + (dh - h) / 2, w, h);
}
const segmenter = typeof Intl.Segmenter === "function" ? new Intl.Segmenter("th", { granularity: "word" }) : null;
function wrap(x, text, maxW) {
  const words = segmenter ? [...segmenter.segment(text)].map(s => s.segment) : text.split(/(\s+)/);
  const lines = [];
  let line = "";
  for (const w of words) {
    if (x.measureText(line + w).width <= maxW || !line) {
      if (x.measureText(line + w).width > maxW) { // single long segment: split by characters
        for (const ch of w) { if (x.measureText(line + ch).width > maxW && line) { lines.push(line); line = ""; } line += ch; }
      } else line += w;
    } else { lines.push(line.trim()); line = w.trimStart(); }
  }
  if (line.trim()) lines.push(line.trim());
  return lines;
}
// Text block with background box; returns height used
function textBox(x, text, cxp, y, maxW, size, fg, bg, scale = 1, maxLines = 3) {
  if (!text) return 0;
  x.save();
  x.font = `800 ${size}px ${FF}`;
  let lines = wrap(x, text, maxW - size);
  if (lines.length > maxLines) { lines = lines.slice(0, maxLines); lines[maxLines - 1] += "…"; }
  const lh = size * 1.3, pad = size * 0.45;
  const w = Math.min(maxW, Math.max(...lines.map(l => x.measureText(l).width)) + pad * 2);
  const h = lines.length * lh + pad * 1.4;
  x.translate(cxp, y + h / 2);
  x.scale(scale, scale);
  const r = BOX === "pill" ? h / 2 : BOX === "block" || BOX === "slant" ? size * 0.15 : size * 0.45;
  x.save();
  if (BOX === "slant") x.transform(1, 0, -0.18, 1, 0, 0);
  if (BOX === "block") { x.fillStyle = "#000c"; x.beginPath(); x.roundRect(-w / 2 + size * 0.16, -h / 2 + size * 0.16, w, h, r); x.fill(); }
  else { x.shadowColor = "#0006"; x.shadowBlur = size * 0.4; x.shadowOffsetY = size * 0.1; }
  x.fillStyle = BOX === "outline" ? "#000b" : bg;
  x.beginPath(); x.roundRect(-w / 2, -h / 2, w, h, r); x.fill();
  if (BOX === "outline") { x.shadowColor = "transparent"; x.strokeStyle = bg === "#0007" ? "#fff8" : bg; x.lineWidth = size * 0.12; x.stroke(); }
  x.restore();
  x.fillStyle = BOX === "outline" ? "#fff" : fg; x.textAlign = "center"; x.textBaseline = "middle";
  lines.forEach((l, i) => x.fillText(l, 0, -h / 2 + pad * 0.7 + lh * (i + 0.5)));
  x.restore();
  return h;
}
const ease = (k) => 1 - Math.pow(1 - Math.min(1, Math.max(0, k)), 3);
const pop = (lt) => lt < 0.25 ? 0.6 + 0.4 * ease(lt / 0.25) + Math.sin(lt / 0.25 * Math.PI) * 0.08 : 1;
const fmtSold = (n) => n >= 1e6 ? (n / 1e6).toFixed(1).replace(/\.0$/, "") + " ล้าน" : n >= 1e3 ? (n / 1e3).toFixed(1).replace(/\.0$/, "") + " พัน" : String(n);

let TL = null;
function activeMedia() { return media.filter(m => m.on); }
// which picture / video a scene shows: 🧑 presenter clips (Google Flow) go where #flowPlace says, photos fill the rest
function mediaFor(i) {
  const a = activeMedia(), fv = flowVids.filter(v => v.on);
  if (!fv.length) return a.length ? a[i % a.length] : null;
  if (!a.length) return fv[i % fv.length];
  const last = (TL?.scenes.length || 2) - 2, place = $("flowPlace").value;
  if (place === "mix") return i % 2 ? a[((i - 1) / 2) % a.length] : fv[(i / 2) % fv.length];
  if (i === 0) return fv[0];
  if (place === "ends" && i === last && last >= 2) return fv[1 % fv.length];
  return a[(i - 1) % a.length];
}
function mediaSrc(m) { return m.kind === "video" ? m.el : m.bmp; }

function drawFrame(t) {
  setSize();
  const { W, H } = dims();
  const u = W / 720;
  const L = look();
  const th = THEMES[L.theme] || THEMES.shopee;
  FF = fontStack(L.font); BOX = L.box;
  TL ||= timeline(0);
  if (!running) TL = timeline(voiceCache.buf && voiceCache.key.startsWith(sayText() + "|") ? voiceCache.buf.duration : 0);
  const sc = TL.scenes.find(s => t >= s.t0 && t < s.t1) || TL.scenes[TL.scenes.length - 1];
  const lt = t - sc.t0, dur = sc.t1 - sc.t0, k = lt / dur;
  const m = sc.end ? (activeMedia()[0] || mediaFor(0)) : mediaFor(sc.i);
  const prev0 = sc.i > 0 && !sc.end ? mediaFor(sc.i - 1) : null;
  const prev = prev0?.full ? null : prev0;

  // background
  const g = cx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, th.bg1); g.addColorStop(1, th.bg2);
  cx.fillStyle = g; cx.fillRect(0, 0, W, H);
  if (m?.bg) { cx.globalAlpha = 0.9; cx.drawImage(m.bg, 0, 0, W, H); cx.globalAlpha = 1; }

  // 🧑 portrait presenter clip: full screen, darkened top/bottom so the texts stay readable
  if (!sc.end && m?.full) {
    cx.save(); cx.globalAlpha = sc.i > 0 ? ease(Math.min(1, lt / 0.25)) : 1;
    drawCover(cx, m.el, 0, 0, W, H, 1, 0);
    const sh = cx.createLinearGradient(0, 0, 0, H);
    sh.addColorStop(0, "#0008"); sh.addColorStop(0.22, "#0000"); sh.addColorStop(0.62, "#0000"); sh.addColorStop(1, "#000a");
    cx.fillStyle = sh; cx.fillRect(0, 0, W, H);
    cx.restore();
  }
  // segmented progress bar
  const n = TL.scenes.length;
  for (let i = 0; i < n; i++) {
    const s = TL.scenes[i], x0 = 24 * u + i * (W - 48 * u) / n, w = (W - 48 * u) / n - 6 * u;
    cx.fillStyle = "#ffffff44"; cx.fillRect(x0, 22 * u, w, 6 * u);
    const f = t >= s.t1 ? 1 : t <= s.t0 ? 0 : (t - s.t0) / (s.t1 - s.t0);
    cx.fillStyle = "#fff"; cx.fillRect(x0, 22 * u, w * f, 6 * u);
  }

  if (sc.end) return drawEnd(t, lt, m, th, W, H, u);


  // main media frame with Ken Burns + crossfade/slide from previous scene
  const fx = 36 * u, fy = 250 * u, fw = W - 72 * u, fh = fw;
  const drawMedia = (mm, scale, pan, alpha, dx) => {
    if (!mm) return;
    cx.save();
    cx.globalAlpha = alpha;
    cx.beginPath(); cx.roundRect(fx + dx, fy, fw, fh, 28 * u); cx.clip();
    cx.fillStyle = "#fff"; cx.fillRect(fx + dx, fy, fw, fh);
    drawCover(cx, mediaSrc(mm), fx + dx, fy, fw, fh, scale, pan);
    cx.restore();
  };
  const dir = sc.i % 2 ? -1 : 1;
  const tr = Math.min(1, lt / 0.35);
  if (!m?.full) {
    cx.save(); cx.shadowColor = "#0008"; cx.shadowBlur = 40 * u; cx.fillStyle = "#0000";
    cx.beginPath(); cx.roundRect(fx, fy, fw, fh, 28 * u); cx.fillStyle = "#fff"; cx.fill(); cx.restore();
    if (prev && tr < 1) drawMedia(prev, 1.1, -dir * 0.4, 1, 0);
    drawMedia(m, 1 + 0.1 * ease(k), dir * 0.4 * (k - 0.5), prev ? ease(tr) : 1, prev ? (1 - ease(tr)) * fw * 0.25 : 0);
  }

  // hook (first scene) / site chip (others)
  if (sc.i === 0 && S.hook) {
    const hk = pop(lt);
    textBox(cx, S.hook, W / 2, 70 * u, W - 60 * u, 54 * u, th.hookText, th.hook, hk, 2);
  } else {
    const label = "🛒 " + (P?.site || "Shopee");
    cx.font = `700 ${28 * u}px ${FF}`;
    const lw = cx.measureText(label).width + 36 * u;
    cx.fillStyle = th.a; cx.beginPath(); cx.roundRect((W - lw) / 2, 120 * u, lw, 52 * u, 26 * u); cx.fill();
    cx.fillStyle = "#fff"; cx.textAlign = "center"; cx.textBaseline = "middle"; cx.fillText(label, W / 2, 146 * u);
  }

  // price sticker
  if ($("showPrice").checked && P?.price) {
    cx.save();
    cx.translate(W - 130 * u, fy + fh - 90 * u);
    cx.rotate(-0.2 + Math.sin(t * 4) * 0.05);
    const s = 1 + Math.sin(t * 6) * 0.03;
    cx.scale(s, s);
    cx.fillStyle = th.sticker || "#ffe14d"; cx.strokeStyle = th.a; cx.lineWidth = 8 * u;
    cx.beginPath();
    if (L.sticker === "burst") {
      for (let i = 0; i < 36; i++) { const a = i / 36 * Math.PI * 2, r = (i % 2 ? 92 : 112) * u; cx.lineTo(Math.cos(a) * r, Math.sin(a) * r); }
      cx.closePath();
    } else if (L.sticker === "tag") cx.roundRect(-118 * u, -82 * u, 236 * u, 164 * u, 26 * u);
    else if (L.sticker === "ribbon") {
      const w = 104 * u, h = 72 * u, n = 20 * u;
      cx.moveTo(-w - n, -h); cx.lineTo(w + n, -h); cx.lineTo(w, 0); cx.lineTo(w + n, h); cx.lineTo(-w - n, h); cx.lineTo(-w, 0); cx.closePath();
    } else cx.arc(0, 0, 96 * u, 0, Math.PI * 2);
    cx.fill(); cx.stroke();
    if (L.sticker === "tag") { cx.fillStyle = th.a; cx.beginPath(); cx.arc(-94 * u, 0, 9 * u, 0, Math.PI * 2); cx.fill(); }
    cx.fillStyle = th.a; cx.textAlign = "center"; cx.textBaseline = "middle";
    const pf = priceFacts(P);
    cx.font = `700 ${26 * u}px ${FF}`; cx.fillText(pf.from ? "เริ่มต้น" : "ราคาเพียง", 0, -34 * u);
    const pr = pf.short;
    cx.font = `900 ${Math.min(58, 300 / glen(pr)) * u}px ${FF}`; cx.fillText(pr, 0, 16 * u);
    cx.restore();
  }
  // sold chip
  if ($("showSold").checked && P?.sold) {
    const label = `🔥 ขายแล้ว ${fmtSold(P.sold)}+ ชิ้น`;
    cx.font = `700 ${28 * u}px ${FF}`;
    const lw = cx.measureText(label).width + 32 * u;
    cx.fillStyle = "#000b"; cx.beginPath(); cx.roundRect(fx + 18 * u, fy + 18 * u, lw, 52 * u, 14 * u); cx.fill();
    cx.fillStyle = "#fff"; cx.textAlign = "left"; cx.textBaseline = "middle"; cx.fillText(label, fx + 34 * u, fy + 44 * u);
  }
  // on-screen text
  textBox(cx, sc.text, W / 2, fy + fh + 50 * u, W - 60 * u, 60 * u, "#fff", th.box, pop(lt), 3);
}
function drawEnd(t, lt, m, th, W, H, u) {
  const sz = 440 * u, x0 = (W - sz) / 2, y0 = 230 * u;
  if (m) {
    cx.save(); cx.shadowColor = "#0008"; cx.shadowBlur = 40 * u;
    cx.beginPath(); cx.roundRect(x0, y0, sz, sz, 28 * u); cx.fillStyle = "#fff"; cx.fill(); cx.restore();
    cx.save(); cx.beginPath(); cx.roundRect(x0, y0, sz, sz, 28 * u); cx.clip();
    drawCover(cx, mediaSrc(m), x0, y0, sz, sz, 1 + 0.05 * Math.min(1, lt / END), 0); cx.restore();
  }
  const name = (P?.title || "").replace(/[\[【(（][^\]】)）]*[\]】)）]/g, " ").replace(/\s+/g, " ").trim();
  textBox(cx, name, W / 2, y0 + sz + 30 * u, W - 80 * u, 34 * u, "#fff", "#0007", 1, 2);
  if ($("showPrice").checked && P?.price) {
    cx.font = `900 ${84 * u}px ${FF}`; cx.textAlign = "center"; cx.textBaseline = "middle";
    const pl = priceFacts(P).label;
    cx.font = `900 ${Math.min(84, 1100 / glen(pl)) * u}px ${FF}`;
    cx.lineWidth = 10 * u; cx.strokeStyle = th.a; cx.strokeText(pl, W / 2, 900 * u);
    cx.fillStyle = "#ffe14d"; cx.fillText(pl, W / 2, 900 * u);
  }
  const pulse = 1 + Math.sin(lt * 7) * 0.05;
  textBox(cx, S.cta || "กดตะกร้าเลย 🛒", W / 2, 990 * u, W - 120 * u, 66 * u, "#fff", th.a, pop(lt) * pulse, 1);
  const bounce = Math.abs(Math.sin(lt * 5)) * 24 * u;
  cx.font = `700 ${34 * u}px ${FF}`; cx.fillStyle = "#fff"; cx.textAlign = "center";
  cx.fillText("ลิงก์อยู่ในตะกร้า / ใต้คลิป", W / 2, 1150 * u);
  cx.font = `${64 * u}px ${FF}`; cx.fillText("👇", W / 2, 1220 * u + bounce);
}

// ---------- play / record ----------
function pickMime() {
  const types = ["video/mp4;codecs=avc1.640028,mp4a.40.2", "video/mp4;codecs=avc1,mp4a.40.2", "video/mp4", "video/webm;codecs=vp9,opus", "video/webm"];
  return types.find(t => window.MediaRecorder && MediaRecorder.isTypeSupported(t)) || "";
}
// Plays the clip on the canvas (and speakers); with record=true returns the recorded Blob.
// the voice that will speak decides ค่ะ / ครับ (the 🧑 presenter decides the voice when there is one)
const speakerGender = () => $("voiceOn").checked ? voiceGender(voiceChoice().voice) : "";
function fixScriptGender() {
  const g = speakerGender();
  if (!g) return;
  const before = JSON.stringify(S);
  S = scriptGender(S, g);
  if (JSON.stringify(S) !== before) { renderScript(); if (P) patchProduct(P.id, { clipScript: S }); }
}
async function play(record) {
  if (!P) throw new Error("เลือกสินค้าก่อน");
  fixScriptGender();
  if (!activeMedia().length && !flowVids.some(v => v.on)) throw new Error("ไม่มีรูปในคลิป — กด 📥 ดึงรูปเพิ่ม หรือ ➕ เพิ่มรูปจากเครื่อง");
  msg($("voiceOn").checked ? "กำลังสร้างเสียงพากย์…" : "");
  const v = await getVoice();
  if (v.error) { msg(v.error + " — ทำคลิปแบบไม่มีเสียงพากย์แทน", "err"); }
  const m = await getMusic().catch(() => null);
  // say what the 🎲 picked
  const vc = voiceChoice();
  await fontsReady;
  const L = look();
  $("musicName").textContent = [
    `🎨 ${THEMES[L.theme]?.name || $("theme").querySelector(`option[value="${L.theme}"]`)?.textContent || L.theme} • ${FONTS[L.font]?.name} • ป้าย${STICKERS[L.sticker]} • กล่อง${BOXES[L.box]}`,
    $("voiceOn").checked && v.buf ? `🎤 ${v.label || TTS_VOICES[vc.voice] || vc.voice} • ${[...$("vstyle").options].find(o => o.value === vc.style)?.textContent || ""}` : "",
    m ? `🎵 ${m.name}` : "",
    v.buf && v.notes?.length ? "⚠️ ใช้เสียงสำรองเพราะ: " + v.notes.join(" • ") : ""].filter(Boolean).join("   ");
  const a = getAC();
  await a.resume();
  TL = timeline(v.buf ? v.buf.duration : 0);
  setSize();

  const dest = a.createMediaStreamDestination();
  const out = record ? dest : a.destination;
  const t0 = a.currentTime + 0.15;
  const srcs = [];
  if (v.buf) {
    const s = a.createBufferSource(); s.buffer = v.buf;
    s.connect(out); if (record) s.connect(a.destination);
    s.start(t0 + 0.2); srcs.push(s);
  }
  if (m) {
    const s = a.createBufferSource(); s.buffer = m.buf; s.loop = true;
    const gn = a.createGain(); const vol = v.buf ? 0.13 : 0.4;
    gn.gain.setValueAtTime(vol, t0); gn.gain.setValueAtTime(vol, t0 + TL.total - 1.2); gn.gain.linearRampToValueAtTime(0, t0 + TL.total);
    s.connect(gn); gn.connect(out); if (record) gn.connect(a.destination);
    s.start(t0); srcs.push(s);
  }

  let rec = null, chunks = [], mime = pickMime();
  if (record) {
    const stream = new MediaStream([...cv.captureStream(30).getVideoTracks(), ...dest.stream.getAudioTracks()]);
    const { W } = dims();
    rec = new MediaRecorder(stream, { mimeType: mime || undefined, videoBitsPerSecond: W >= 1080 ? 10e6 : 6e6, audioBitsPerSecond: 160e3 });
    rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    rec.start(250);
  }
  running = { stopped: false };
  let curVid = null;
  await new Promise((resolve) => {
    running.stop = () => { running.stopped = true; resolve(); };
    const tick = () => {
      if (running.stopped) return;
      const t = a.currentTime - t0;
      if (t >= TL.total) return resolve();
      // keep local video clips playing in their scene
      const sc = TL.scenes.find(s => t >= s.t0 && t < s.t1);
      const m = sc && (sc.end ? null : mediaFor(sc.i));
      if (!m?.el && curVid) { curVid.pause(); curVid = null; }
      if (m?.kind === "video" && curVid !== m.el) { curVid?.pause(); curVid = m.el; m.el.currentTime = 0; m.el.play().catch(() => {}); }
      drawFrame(Math.max(0, t));
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  curVid?.pause();
  srcs.forEach(s => { try { s.stop(); } catch (e) {} });
  const stopped = running.stopped;
  running = null;
  if (!rec) return null;
  await new Promise(r => { rec.onstop = r; rec.stop(); });
  if (stopped) return null;
  return new Blob(chunks, { type: (mime || "video/webm").split(";")[0] });
}

const safeName = (s) => (s || "clip").replace(/[\\/:*?"<>|#\n\r]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 60);
let lastUrl = null;
let lastClipId = null;
// Thai names fail on some systems ("Invalid filename") → fall back to an ASCII name
async function saveFile(url, filename, ascii) {
  try { await chrome.downloads.download({ url, filename }); return filename; }
  catch (e) { await chrome.downloads.download({ url, filename: ascii }); return ascii; }
}
async function showResult(blob, autoSave) {
  if (lastUrl) URL.revokeObjectURL(lastUrl);
  lastUrl = URL.createObjectURL(blob);
  const ext = blob.type.includes("mp4") ? "mp4" : "webm";
  const stamp = new Date().toLocaleString("sv-SE").replace(/[: ]/g, "-").slice(0, 16);
  let filename = `AutoPostClips/${safeName(P.title)}-${stamp}.${ext}`;
  const ascii = `AutoPostClips/clip-${P.id}-${stamp}.${ext}`;
  $("out").hidden = false;
  $("vid").src = lastUrl;
  $("dl").href = lastUrl;
  $("dl").download = filename.split("/")[1];
  $("dl").onclick = (e) => { e.preventDefault(); saveFile(lastUrl, filename, ascii).catch(err => msg("บันทึกไม่ได้: " + err.message, "err")); };
  $("dl").textContent = `⬇️ บันทึกคลิป (.${ext}, ${(blob.size / 1e6).toFixed(1)} MB)`;
  const ups = [["TikTok", "https://www.tiktok.com/tiktokstudio/upload"], ["Reels", "https://www.facebook.com/reels/create"], ["Shopee Video", "https://seller.shopee.co.th/creator-center/video-upload"], ["YouTube", "https://studio.youtube.com/"]];
  $("uploads").innerHTML = ups.map(([n, u]) => `<a class="sm btnlike" target="_blank" href="${u}">↗️ ${n}</a>`).join("");
  if (autoSave) filename = await saveFile(lastUrl, filename, ascii);
  lastClipId = "c" + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
  await putClip({ id: lastClipId, productId: P.id, title: P.title, blob, mime: blob.type, caption: S.caption, link: P.link || "", image: P.images?.[0] || "", at: Date.now() });
  pruneClips().catch(() => {});
  await patchProduct(P.id, { clip: { at: Date.now(), file: filename, caption: S.caption, clipId: lastClipId }, clipScript: S });
  return filename;
}
// the product's latest saved clip (made earlier) → show it with the 📤 buttons, without saving it again
async function showSaved(pid) {
  const all = (await clipTx("readonly", st => st.getAll()).catch(() => [])) || [];
  const c = (P?.clip?.clipId && all.find(x => x.id === P.clip.clipId)) || all.filter(x => x.productId === pid).sort((a, b) => b.at - a.at)[0];
  if (!c?.blob || P?.id !== pid) return;
  if (lastUrl) URL.revokeObjectURL(lastUrl);
  lastUrl = URL.createObjectURL(c.blob);
  lastClipId = c.id;
  const file = (P.clip?.file || `AutoPostClips/clip-${pid}.mp4`);
  $("out").hidden = false;
  $("vid").src = lastUrl;
  $("dl").href = lastUrl;
  $("dl").download = file.split("/").pop();
  $("dl").onclick = null;
  $("dl").textContent = `⬇️ บันทึกคลิปเดิม (${(c.blob.size / 1e6).toFixed(1)} MB)`;
}
// ---------- 📤 posting ----------
// ---------- 🔗 affiliate link of the current product ----------
function renderLink() {
  $("cLink").value = P?.link || "";
  $("cLinkNote").textContent = P?.link ? "✅ มีลิงก์แล้ว" : /^https?:/.test(P?.url || "")
    ? "⚠️ ยังไม่มีลิงก์ — กด 🔗 สร้างลิงก์ (ตอนโพสต์ Facebook ระบบจะลองสร้างให้เองด้วย)"
    : "⚠️ ยังไม่มีลิงก์ และสินค้านี้มาจากหน้าค้นหา Affiliate (ไม่มีลิงก์หน้าสินค้า) → ไปที่หน้า Affiliate กด \"เอา ลิงก์\" ที่สินค้านี้ แล้ววางในช่องนี้";
  $("cLinkNote").style.color = P?.link ? "" : "#b45309";
}
$("cLink").addEventListener("change", async () => {
  const v = $("cLink").value.trim();
  if (v && !/^https?:\/\//.test(v)) return msg("ลิงก์ต้องขึ้นต้นด้วย https://", "err");
  await patchProduct(P.id, { link: v });
  renderLink();
});
$("cMkLink").addEventListener("click", async () => {
  if (!/^https?:/.test(P?.url || "")) return renderLink();
  $("cMkLink").disabled = true; $("cLinkNote").textContent = "กำลังสร้างลิงก์ (เปิดแท็บ Affiliate เบื้องหลังชั่วคราว)…";
  const { settings = {} } = await chrome.storage.local.get("settings");
  const r = await send({ cmd: "aff", url: P.url, subId: settings.subId });
  $("cMkLink").disabled = false;
  if (r?.link) await patchProduct(P.id, { link: r.link });
  renderLink();
  if (r?.error) { $("cLinkNote").textContent = "สร้างลิงก์ไม่ได้: " + r.error; }
});

$("postFb").addEventListener("click", async () => {
  if (!lastClipId) return;
  if (!P.link && $("fbProd").checked && !/^https?:/.test(P.url || "") &&
      !confirm("สินค้านี้ยังไม่มีลิงก์ Affiliate — Reels จะไม่มีลิงก์ให้กดซื้อ\n\nวางลิงก์ในช่อง \"ลิงก์ Affiliate\" ก่อนดีกว่า\nกด OK เพื่อโพสต์ต่อโดยไม่มีลิงก์")) return;
  msg(P.link || !/^https?:/.test(P.url || "") ? "📘 กำลังเปิด Facebook…" : "🔗 กำลังสร้างลิงก์ Affiliate แล้วเปิด Facebook…");
  const r = await send({ cmd: "postClip", id: lastClipId, platform: "fbreels" });
  if (r?.error) msg(r.error, "err");
});
$("postTg").addEventListener("click", async () => {
  if (!lastClipId) return;
  $("postTg").disabled = true; msg("📱 กำลังส่งคลิปเข้า Telegram…");
  try { await tgSendClip(await getClip(lastClipId)); msg("✅ ส่งเข้ามือถือแล้ว เปิด Telegram → กดค้างที่คลิป → แชร์ไปแอป Shopee (หรือบันทึกลงเครื่องแล้วอัปโหลดใน Shopee Video)", "ok"); }
  catch (e) { msg("ส่งไม่สำเร็จ: " + e.message, "err"); }
  $("postTg").disabled = false;
});
$("postSp").addEventListener("click", async () => {
  if (!lastClipId) return;
  if (!P.link && !/^https?:/.test(P.url || "") &&
      !confirm("สินค้านี้ยังไม่มีลิงก์ Affiliate — คลิปจะไม่มีตะกร้าสินค้า\n\nวางลิงก์ในช่อง \"ลิงก์ Affiliate\" ก่อนดีกว่า\nกด OK เพื่อโพสต์ต่อโดยไม่มีตะกร้า")) return;
  $("postSp").disabled = true; msg("📱 กำลังส่งงานไป iPhone…");
  const r = await send({ cmd: "postClip", id: lastClipId, platform: "shopeeip" });
  $("postSp").disabled = false;
  if (r?.error) msg(r.error, "err");
});
// both at once: the iPhone job runs in the background on the Mac while Facebook opens in a tab.
// Shopee goes first so a missing affiliate link is made once and stored for the Facebook post too.
$("postBoth").addEventListener("click", async () => {
  if (!lastClipId) return;
  if (!P.link && !/^https?:/.test(P.url || "") &&
      !confirm("สินค้านี้ยังไม่มีลิงก์ Affiliate — ทั้ง Reels และ Shopee จะไม่มีลิงก์/ตะกร้าสินค้า\n\nวางลิงก์ในช่อง \"ลิงก์ Affiliate\" ก่อนดีกว่า\nกด OK เพื่อโพสต์ต่อโดยไม่มีลิงก์")) return;
  $("postBoth").disabled = true; $("postSp").disabled = true;
  msg("📱 กำลังส่งงานไป iPhone…");
  const sp = await send({ cmd: "postClip", id: lastClipId, platform: "shopeeip" });
  // say why Shopee did not start BEFORE Facebook takes the screen (a message on this page is hidden behind the new tab)
  if (sp?.error) {
    msg("📱 Shopee ไม่ได้เริ่ม: " + sp.error, "err");
    if (!confirm("📱 Shopee Video (iPhone) ไม่ได้เริ่ม:\n" + sp.error + "\n\nกด OK เพื่อโพสต์ Facebook Reels อย่างเดียว / ยกเลิก เพื่อไม่โพสต์")) {
      $("postBoth").disabled = false; $("postSp").disabled = false; return;
    }
  }
  msg("📘 กำลังเปิด Facebook…");
  const fb = await send({ cmd: "postClip", id: lastClipId, platform: "fbreels" });
  $("postBoth").disabled = false; $("postSp").disabled = false;
  const errs = [sp?.error && "Shopee: " + sp.error, fb?.error && "Facebook: " + fb.error].filter(Boolean);
  if (errs.length) msg(errs.join(" • "), "err");
  else msg("🚀 ส่งงานแล้ว — Facebook เปิดในแท็บใหม่, iPhone กำลังทำ Shopee Video อยู่ (สถานะจะขึ้นตรงนี้)", "ok");
});
// progress of the iPhone job (background polls the Mac helper and stores spStatus)
chrome.storage.onChanged.addListener((ch) => {
  const st = ch.spStatus?.newValue;
  if (st) msg("📱 Shopee (iPhone): " + st.msg, st.state === "error" ? "err" : /ready|posted/.test(st.state) ? "ok" : "");
});
// After-clip actions (manual 🎬 and ⚡ auto). n = index in the batch (for queue spacing)
async function afterClip(n) {
  const notes = [];
  if ($("afTg").checked) {
    try { await tgSendClip(await getClip(lastClipId)); notes.push("📱 ส่งเข้ามือถือแล้ว"); }
    catch (e) { notes.push("📱 ส่งไม่สำเร็จ: " + e.message); }
  }
  if ($("afFb").checked) {
    const start = Math.max(Date.now(), new Date($("afStart").value).getTime() || Date.now());
    const at = start + n * Math.max(0, +$("afGap").value || 0) * 60000;
    const { queue = [] } = await chrome.storage.local.get("queue");
    queue.push({ id: lastClipId + "f", productId: P.id, title: P.title, image: P.images?.[0] || "", platform: "fbreels",
      caption: clipPostText({ caption: S.caption, link: P.link }), clipId: lastClipId, at, status: "wait" });
    await chrome.storage.local.set({ queue });
    send({ cmd: "queueChanged" });
    notes.push("📘 เข้าคิว Facebook " + new Date(at).toLocaleString("th-TH", { hour12: false, day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }));
  }
  if ($("afSp").checked) {
    const start = Math.max(Date.now(), new Date($("afStart").value).getTime() || Date.now());
    const at = start + n * Math.max(0, +$("afGap").value || 0) * 60000;
    const { queue = [] } = await chrome.storage.local.get("queue");
    queue.push({ id: lastClipId + "s", productId: P.id, title: P.title, image: P.images?.[0] || "", platform: "shopeeip",
      caption: S.caption || "", clipId: lastClipId, at, status: "wait" });
    await chrome.storage.local.set({ queue });
    send({ cmd: "queueChanged" });
    notes.push("📱 เข้าคิว Shopee Video " + new Date(at).toLocaleString("th-TH", { hour12: false, day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }));
  }
  if ($("afBoth").checked) {
    const start = Math.max(Date.now(), new Date($("afStart").value).getTime() || Date.now());
    const at = start + n * Math.max(0, +$("afGap").value || 0) * 60000;
    const { queue = [] } = await chrome.storage.local.get("queue");
    queue.push({ id: lastClipId + "b", productId: P.id, title: P.title, image: P.images?.[0] || "", platform: "both",
      caption: clipPostText({ caption: S.caption, link: P.link }), clipId: lastClipId, at, status: "wait" });
    await chrome.storage.local.set({ queue });
    send({ cmd: "queueChanged" });
    notes.push("📘📱 เข้าคิว Facebook + Shopee " + new Date(at).toLocaleString("th-TH", { hour12: false, day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }));
  }
  if (($("afFb").checked || $("afSp").checked || $("afBoth").checked) && !P.link) notes.push("⚠️ ยังไม่มีลิงก์ Affiliate");
  return notes;
}
(async () => {
  const { settings = {} } = await chrome.storage.local.get("settings");
  $("afTg").checked = !!settings.clipAfterTg;
  $("afFb").checked = !!settings.clipAfterFb;
  $("afGap").value = settings.clipFbGap ?? 60;
  $("fbProd").checked = settings.fbAddProduct !== false;
  $("fbAuto").checked = !!settings.fbAutoPost;
  $("fbAi").checked = settings.fbAiLabel !== false;
  $("afSp").checked = !!settings.clipAfterSp;
  $("afBoth").checked = !!settings.clipAfterBoth && !settings.clipAfterFb && !settings.clipAfterSp;
  $("spAuto").checked = !!settings.spAutoPost;
  $("spMax").value = settings.spMaxDay || 5;
  $("spHours").value = settings.spHours || "8-22";
  const d = new Date(Date.now() + 10 * 60000);
  $("afStart").value = new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
})();
// "both" and the single FB / Shopee queue options would queue the clip twice: ticking one side unticks the other
$("afBoth").addEventListener("change", () => { if ($("afBoth").checked) $("afFb").checked = $("afSp").checked = false; });
for (const id of ["afFb", "afSp"]) $(id).addEventListener("change", () => { if ($(id).checked) $("afBoth").checked = false; });
for (const id of ["afTg", "afFb", "afGap", "fbProd", "fbAuto", "fbAi", "afSp", "afBoth", "spAuto", "spMax", "spHours"]) $(id).addEventListener("change", async () => {
  const { settings = {} } = await chrome.storage.local.get("settings");
  await chrome.storage.local.set({ settings: { ...settings, clipAfterTg: $("afTg").checked, clipAfterFb: $("afFb").checked, clipFbGap: +$("afGap").value,
    fbAddProduct: $("fbProd").checked, fbAutoPost: $("fbAuto").checked, fbAiLabel: $("fbAi").checked, clipAfterSp: $("afSp").checked, clipAfterBoth: $("afBoth").checked, spAutoPost: $("spAuto").checked,
    spMaxDay: Math.max(1, +$("spMax").value || 5), spHours: $("spHours").value.trim() || "8-22" } });
});

$("copyCap").addEventListener("click", async () => {
  const link = P?.link ? "\n🛒 " + P.link : "";
  await navigator.clipboard.writeText((S.caption || "") + link);
  $("copyCap").textContent = "✓ คัดลอกแล้ว"; setTimeout(() => ($("copyCap").textContent = "📋 คัดลอกแคปชัน"), 1500);
});

function lock(on) {
  for (const id of ["preview", "make", "auto", "aiScript", "tplScript", "prod", "moreImgs", "postFb", "postTg", "postSp", "postBoth"]) $(id).disabled = on;
  $("stop").hidden = !on;
  chrome.storage.session.set({ busyUntil: on ? Date.now() + 30 * 60e3 : 0 }).catch(() => {});
}
$("stop").addEventListener("click", () => { stopAll = true; running?.stop(); });
$("preview").addEventListener("click", async () => {
  lock(true);
  try { await play(false); if (!$("msg").className.includes("err")) msg(""); } catch (e) { msg(e.message, "err"); }
  lock(false); drawFrame(0.6);
});
$("make").addEventListener("click", async () => {
  lock(true);
  try {
    if (!S.scenes.length) { S = templateClipScript(P, { promo: promoOpts() }); renderScript(); }
    msg("🎬 กำลังอัดคลิป… เปิดแท็บนี้ค้างไว้");
    const blob = await play(true);
    const err = $("msg").className.includes("err");
    if (blob) {
      await showResult(blob, false);
      const notes = await afterClip(0);
      if (!err) msg("✅ คลิปเสร็จแล้ว กด ⬇️ บันทึกคลิป" + (notes.length ? "\n" + notes.join("\n") : ""), "ok");
    }
    else msg("หยุดแล้ว");
  } catch (e) { msg(e.message, "err"); }
  lock(false); drawFrame(0.6);
});

// ⚡ Full auto: (for every selected product) AI script → voice → record → save to Downloads/AutoPostClips
$("auto").addEventListener("click", async () => {
  stopAll = false;
  lock(true);
  const list = ids.length ? ids : [P?.id].filter(Boolean);
  const done = [], notes = [];
  for (let n = 0; n < list.length && !stopAll; n++) {
    if (P?.id !== list[n]) await selectProduct(list[n]);
    if (!P) continue;
    const tag = list.length > 1 ? `(${n + 1}/${list.length}) ` : "";
    if (imgMode() === "auto" && activeMedia().length < imgCount() && /^https?:/.test(P.url || "") && !(P.imagePool || []).length) {
      msg(tag + "กำลังดึงรูปจากหน้าสินค้า…");
      const g = await grabMore();
      if (g.error) notes.push(P.title.slice(0, 30) + ": ดึงรูปเพิ่มไม่ได้ (" + g.error + ")");
    }
    if ($("flowInAuto").checked && !flowVids.length && !stopAll) {
      msg(tag + "🧑 กำลังทำคลิปคน (Google Flow 1–3 นาที · Kling อาจนานกว่า)…");
      const f = await flowMake("", true);
      if (f.error) notes.push(P.title.slice(0, 30) + ": ไม่ได้คลิปคน (" + f.error + ") — ใช้รูปอย่างเดียว");
      else await loadFlowVids(P.id);
    }
    msg(tag + "AI กำลังเขียนสคริปต์: " + P.title.slice(0, 40));
    const r = await aiScript();
    if (r.error) { S = templateClipScript(P, { promo: promoOpts() }); renderScript(); notes.push(P.title.slice(0, 30) + ": ใช้แม่แบบแทน AI (" + r.error + ")"); }
    if (stopAll) break;
    msg(tag + "กำลังทำเสียงพากย์และอัดคลิป… เปิดแท็บนี้ค้างไว้");
    try {
      const blob = await play(true);
      if (!blob) break;
      done.push(await showResult(blob, true));
      for (const t of await afterClip(done.length - 1)) if (!/แล้ว$|^📘/.test(t)) notes.push(P.title.slice(0, 30) + ": " + t);
    } catch (e) { notes.push(P.title.slice(0, 30) + ": " + e.message); }
    if (n < list.length - 1) await wait(3000);
  }
  lock(false);
  msg(`✅ ทำคลิปเสร็จ ${done.length} คลิป บันทึกไว้ที่ Downloads/AutoPostClips` + (notes.length ? "\n⚠️ " + notes.join("\n⚠️ ") : ""), done.length ? "ok" : "err");
});

async function selectProduct(id) {
  P = products.find(p => p.id === id) || null;
  $("prod").value = id;
  voiceCache = { key: "", buf: null };
  newPicks();                                   // 🎲 a new random voice / style / song for each product
  $("out").hidden = true;
  S = P?.clipScript ? structuredClone(P.clipScript) : P ? templateClipScript(P, { promo: promoOpts() }) : { hook: "", scenes: [], cta: "", caption: "" };
  renderScript();
  renderPriceInfo();
  renderLink();
  flowPrompts = []; flowBrief = null; flowRefs = []; renderFlowRefs();
  if (P) { await loadMedia(P); await loadFlowVids(P.id); if (P.clip) showSaved(P.id); }
}
$("prod").addEventListener("change", () => selectProduct($("prod").value));

(async function init() {
  // remember the last choices (tone, length, voice, style, theme, resolution, labels)
  await renderMusic().catch(() => {});
  await rememberUI("clip", ["tone", "secs", "voiceOn", "voice", "vstyle", "theme", "fontSel", "stickerSel", "boxSel", "res", "showPrice", "showSold", "musicSel", "promoOn", "promoText", "ttsProv", "flowWho", "flowPlace", "flowMode", "flowModel", "flowGo", "flowInAuto", "flowSvc", "klingQ"]);
  await loadProducts();
  fillSelect();
  const { currentId } = await chrome.storage.local.get("currentId");
  const first = ids[0] || (products.some(p => p.id === currentId) ? currentId : products[0]?.id);
  if (first) await selectProduct(first);
  else msg("ยังไม่มีสินค้าในคลัง — เพิ่มสินค้าจากแผง AutoPost Studio ก่อน", "err");
})();
