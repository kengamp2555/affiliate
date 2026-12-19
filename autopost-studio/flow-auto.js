// Google Flow content script (AutoPost Studio 🧑 presenter clips). Picks up storage.local apFlowJob from the clip
// page: new project → Video · Ingredients/Frames · 9:16 · x1 · Veo Lite → uploads the product photos → types the
// prompt → Start generation → waits for the new video → hands its URL/bytes to the background, which stores it
// with the product (IndexedDB "autopost-flow") and tells the clip page. Flow's UI is found by aria-labels/text
// (same approach as the owner's "Shopee Media Download" extension); every miss is logged in the helper box.
(() => {
  if (window.top !== window) return;
  const sleep = (ms) => new Promise(r => setTimeout(r, ms));
  const txt = (el) => (el?.innerText || el?.textContent || "").replace(/\s+/g, " ").trim();
  const visible = (el) => !!(el && el.getClientRects().length);
  const esc = () => document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));

  let box;
  function log(msg, kind = "") {
    if (!box) {
      box = document.createElement("div");
      Object.assign(box.style, { position: "fixed", left: "16px", bottom: "70px", zIndex: 2147483647, width: "340px", background: "#1f2328", color: "#fff",
        font: "13px/1.5 sans-serif", padding: "10px 12px", borderRadius: "10px", boxShadow: "0 8px 24px rgba(0,0,0,.4)", maxHeight: "45vh", overflow: "auto" });
      box.innerHTML = '<b style="color:#fb923c">🧑 AutoPost Studio → Flow</b><div></div>';
      document.body.appendChild(box);
    }
    const line = document.createElement("div");
    line.textContent = msg;
    if (kind === "err") line.style.color = "#fca5a5";
    if (kind === "ok") line.style.color = "#86efac";
    box.lastChild.appendChild(line);
    box.scrollTop = box.scrollHeight;
    console.log("[AutoPost→Flow]", msg);
  }
  async function waitFor(fn, timeout = 30000, step = 400) {
    const end = Date.now() + timeout;
    while (Date.now() < end) { const v = await fn(); if (v) return v; await sleep(step); }
    return null;
  }
  const byText = (sel, re) => [...document.querySelectorAll(sel)].find(el => visible(el) && re.test(txt(el)));
  const promptBox = () => [...document.querySelectorAll('[role="textbox"][contenteditable="true"]')].find(visible);
  const pickerOpen = () => [...document.querySelectorAll('.cdk-overlay-pane, [role="dialog"]')]
    .find(p => visible(p) && [...p.querySelectorAll("button")].some(b => /Upload media/i.test(txt(b))))
    || [...document.querySelectorAll('[aria-label="Asset list"]')].find(visible);
  const assetOptions = () => [...document.querySelectorAll('[role="option"]')].filter(visible);
  const chipCount = () => document.querySelectorAll('[aria-label="Ingredient"]').length;
  function dataUrlToFile(img) {
    const [head, b64] = img.dataUrl.split(",");
    const bin = atob(b64), arr = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    return new File([arr], img.name, { type: img.type || head.slice(5, head.indexOf(";")) });
  }

  // The 2026 home page has its own prompt box, so "a prompt box" no longer means "inside a project"
  const inProject = () => /\/project\//.test(location.pathname);
  async function openProject() {
    if (inProject() && promptBox()) return;
    await waitFor(() => promptBox() || byText("button, a, [role=button]", /New project|โปรเจกต์ใหม่/i), 25000);
    const btn = await waitFor(() => byText("button, a, [role=button]", /^\W*(add_2|add)?\s*(New project|โปรเจกต์ใหม่)$/i) || byText("button, a, [role=button]", /New project|โปรเจกต์ใหม่/i) ||
      document.querySelector('[aria-label*="New project" i]'), 6000);
    if (btn) {
      btn.click();
      log("สร้างโปรเจกต์ใหม่…");
      await waitFor(() => inProject() && promptBox(), 30000);
      await sleep(1500);
    } else if (promptBox()) log("ใช้ช่องสร้างงานในหน้าแรกของ Flow");
    else throw new Error('หาปุ่ม "New project" ไม่เจอ (ล็อกอิน Google ใน Flow แล้วหรือยัง?)');
  }
  const MODELS = { "veo-lite": { name: /Veo 3\.1\s*-?\s*Lite|Veo.*Lite/i, label: "Veo 3.1 Lite" }, "veo-fast": { name: /Veo.*Fast/i, label: "Veo Fast" } };
  const CHOICE = 'button, [role="radio"], [role="tab"], [role="option"], [role="menuitem"], [role="menuitemradio"], [role="button"]';
  const choice = (re) => [...document.querySelectorAll(CHOICE)].find(x => visible(x) && re.test(txt(x).replace(/\s*(info|arrow_drop_down|expand_more|check)$/i, "")));
  const isOn = (b) => b.getAttribute("aria-checked") === "true" || b.getAttribute("aria-selected") === "true" || b.getAttribute("aria-pressed") === "true" || b.getAttribute("data-state") === "active";
  async function chooseModel(model) {
    const m = MODELS[model] || MODELS["veo-lite"];
    const btn = document.querySelector('[aria-label="Select model family"]') ||
      [...document.querySelectorAll('button, [role="button"], [role="combobox"]')].find(b => visible(b) && /Veo|Omni|Nano Banana|Imagen/i.test(txt(b)) && txt(b).length < 40);
    if (!btn) return log("⚠️ หาตัวเลือกโมเดลไม่เจอ — ตรวจโมเดลเองก่อนเจน", "err");
    if (m.name.test(txt(btn))) return;
    btn.click();
    const item = await waitFor(() => [...document.querySelectorAll('[role="menuitem"], [role="option"]')].find(e => visible(e) && m.name.test(txt(e))), 5000);
    if (item) { item.click(); await sleep(900); }
    else { esc(); log(`⚠️ ไม่พบโมเดล ${m.label} — ใช้โมเดลที่ตั้งอยู่แทน`, "err"); }
  }
  async function setSettings(job) {
    const trigger = await waitFor(() => document.querySelector('[aria-label="Settings trigger"]'), 10000);
    if (!trigger) return log("⚠️ หาปุ่มตั้งค่าไม่เจอ — ตรวจเองว่าเป็น Video · 9:16", "err");
    trigger.click();
    await sleep(800);
    // Video tab first (the model list depends on it), then the model, then aspect (now a dropdown), mode, x1
    const vid = choice(/^\S*\s*Video$/i);
    if (vid && !isOn(vid)) { vid.click(); await sleep(900); }
    await chooseModel(job.model);
    const r916 = choice(/^\S*\s*9:16$/);
    if (r916) { if (!isOn(r916)) { r916.click(); await sleep(500); } }
    else {
      const dd = choice(/^\S*\s*(16:9|1:1|4:3|3:4|21:9)$/);
      if (dd) { dd.click(); const o = await waitFor(() => choice(/^\S*\s*9:16$/), 3000); if (o) { o.click(); await sleep(600); } else { esc(); log("⚠️ ตั้ง 9:16 ไม่ได้ — ตั้งเองก่อนเจน", "err"); } }
    }
    for (const re of [job.mode === "frames" ? /Frames$/i : /Ingredients$/i, /^x1$/i]) {
      const b = choice(re);
      if (!b) { if (!/Ingredients|Frames/.test(re.source)) log(`⚠️ ไม่พบตัวเลือก ${re.source}`, "err"); continue; }
      if (!isOn(b)) { b.click(); await sleep(500); }
    }
    const credits = (txt(document.body).match(/Generating will use (\d+) credits/i) || [])[1];
    if (credits) log(`เจน 1 คลิปใช้ ${credits} เครดิต`);
    log("โมเดล: " + txt(document.querySelector('[aria-label="Select model family"]')).replace(/arrow_drop_down/, "").trim());
    trigger.click();
    await sleep(500); esc(); await sleep(400);
  }
  // the "+" beside the prompt box (aria-label changed in the 2026 redesign → also any small add button in the composer)
  const plusButton = () => document.querySelector('[aria-label="Add ingredients to the prompt box"]') ||
    [...document.querySelectorAll('[aria-label]')].find(b => visible(b) && /add.*(ingredient|media|image|asset)|upload|attach|เพิ่ม(รูป|สื่อ)/i.test(b.getAttribute("aria-label"))) ||
    [...composer().querySelectorAll("button")].find(b => visible(b) && /^(add|add_2|\+)$/i.test(txt(b)));
  let pickerOpener = plusButton;
  async function openPicker() {
    if (pickerOpen()) return true;
    const add = pickerOpener();
    if (!add) throw new Error("หาปุ่มเพิ่มรูปในช่อง prompt ไม่เจอ");
    add.click();
    return !!(await waitFor(pickerOpen, 8000));
  }
  function composer() {
    let c = promptBox();
    const hasGo = !!document.querySelector('[aria-label="Start generation"]');
    for (let i = 0; i < 8 && c && (hasGo ? !c.querySelector('[aria-label="Start generation"]') : c.querySelectorAll("button").length < 2); i++) c = c.parentElement;
    return c || document.body;
  }
  const startTrigger = () => [...composer().querySelectorAll(".frame-trigger")].filter(visible)[0] || null;
  function firstFrameSlot() {
    const t = startTrigger();
    if (t) return t.querySelector("button") || t;
    const label = (b) => (b.getAttribute("aria-label") || "") + " " + txt(b);
    return [...composer().querySelectorAll("button")].filter(visible).find(b => /^(Start|First frame|เริ่ม|เริ่มต้น|เฟรมแรก|ภาพแรก)$/i.test(label(b).trim())) || null;
  }
  const startHasImage = () => !!startTrigger()?.querySelector("img");
  async function uploadImages(images) {
    await openPicker();
    const up = await waitFor(() => byText("button", /Upload media/i), 8000);
    if (!up) throw new Error('หาปุ่ม "Upload media" ไม่เจอ');
    document.documentElement.dataset.apBlockFile = "1";
    up.click();
    const input = await waitFor(() => document.querySelector('input[type="file"][data-ap-captured]') || [...document.querySelectorAll('input[type="file"]')].pop(), 5000);
    document.documentElement.dataset.apBlockFile = "0";
    if (!input) throw new Error("หาช่องอัปโหลดไฟล์ไม่เจอ");
    input.removeAttribute("data-ap-captured");
    const dt = new DataTransfer();
    images.forEach(img => dt.items.add(dataUrlToFile(img)));
    input.files = dt.files;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
    log(`อัปโหลดรูป ${images.length} รูป… (รอ Flow ประมวลผล)`);
    const names = images.map(i => i.name.replace(/\.\w+$/, ""));
    let reopened = 0;
    const ok = await waitFor(async () => {
      if (!pickerOpen() && reopened < 3) { reopened++; await openPicker(); }
      const opts = assetOptions().map(txt);
      return names.every(n => opts.some(o => o.includes(n) && !/Uploading|กำลังอัปโหลด/i.test(o)));
    }, 180000, 1500);
    if (!ok) throw new Error("อัปโหลดรูปไม่เสร็จภายใน 3 นาที");
    log("อัปโหลดรูปเสร็จ ✓", "ok");
  }
  async function setFirstFrame(img) {
    const slot = await waitFor(firstFrameSlot, 6000);
    if (!slot) return false;
    pickerOpener = firstFrameSlot;
    await uploadImages([img]);
    if (startHasImage()) return true;
    const base = img.name.replace(/\.\w+$/, "");
    await openPicker();
    const opt = await waitFor(() => assetOptions().find(o => txt(o).includes(base) && !/Uploading/i.test(txt(o))), 15000);
    if (!opt) return false;
    opt.click();
    let ok = await waitFor(startHasImage, 5000);
    if (!ok) { const b = byText("button", /^(Add to prompt|Select|Use|Done|เลือก|ใช้)$/i); if (b) { b.click(); ok = await waitFor(startHasImage, 4000); } }
    if (pickerOpen()) esc();
    return !!ok;
  }
  async function switchToIngredients() {
    const trigger = document.querySelector('[aria-label="Settings trigger"]');
    trigger?.click(); await sleep(700);
    const b = [...document.querySelectorAll('button[role="radio"]')].find(x => visible(x) && /Ingredients$/i.test(txt(x)));
    if (b && b.getAttribute("aria-checked") !== "true") { b.click(); await sleep(500); }
    trigger?.click(); await sleep(400); esc();
    pickerOpener = plusButton;
  }
  async function addIngredients(images) {
    let added = 0;
    for (const img of images) {
      const base = img.name.replace(/\.\w+$/, "");
      await openPicker();
      const opt = await waitFor(() => assetOptions().find(o => txt(o).includes(base) && !/Uploading/i.test(txt(o))), 15000);
      if (!opt) { log(`⚠️ ไม่พบ ${img.name} ในรายการ`, "err"); continue; }
      const before = chipCount();
      opt.scrollIntoView({ block: "center" });
      opt.click();
      let ok = await waitFor(() => chipCount() > before, 3000);
      if (!ok) { const b = byText("button", /^Add to prompt$/i); if (b) { b.click(); ok = await waitFor(() => chipCount() > before, 4000); } }
      if (ok) added++; else log(`⚠️ ใส่ ${img.name} เป็น Ingredient ไม่สำเร็จ`, "err");
      await sleep(800);
    }
    if (pickerOpen()) esc();
    log(`ใส่รูปสินค้า ${added}/${images.length} รูป`, added === images.length ? "ok" : "err");
    return added;
  }
  async function typePrompt(prompt) {
    const tb = await waitFor(promptBox, 10000);
    if (!tb) throw new Error("หาช่องพิมพ์ prompt ไม่เจอ");
    const head = prompt.replace(/\s+/g, " ").trim().slice(0, 30);
    tb.focus();
    document.execCommand("selectAll", false, null);
    document.execCommand("insertText", false, prompt);
    await sleep(500);
    if (!txt(tb).includes(head)) {
      const dt = new DataTransfer(); dt.setData("text/plain", prompt);
      tb.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
      await sleep(500);
    }
    const ok = txt(tb).includes(head);
    log(ok ? "ใส่ prompt แล้ว ✓" : "⚠️ ใส่ prompt ไม่สำเร็จ — กด Cmd+V วางเอง (คัดลอกไว้ให้แล้ว)", ok ? "ok" : "err");
    if (!ok) navigator.clipboard?.writeText(prompt).catch(() => {});
    return ok;
  }

  // ---------- the finished video ----------
  const vidSrc = (v) => v.currentSrc || v.src || v.querySelector("source")?.src || "";
  const allSrcs = () => new Set([...document.querySelectorAll("video")].map(vidSrc).filter(Boolean));
  const FAIL_RE = /result was blocked|prominent person|generation failed|failed to generate|couldn'?t generate|could not generate|might violate|violates? our|not enough credits|out of credits|insufficient credits|สร้างไม่สำเร็จ|เครดิตไม่พอ/i;
  async function sendVideo(job, src) {
    log("📥 ได้วิดีโอแล้ว กำลังส่งเข้า AutoPost Studio…");
    let dataUrl = "", pageErr = "";
    if (src.startsWith("blob:") || new URL(src, location.href).origin === location.origin) try {
      const b = await (await fetch(src, { credentials: "include" })).blob();
      if (b.size > 10000) dataUrl = await new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.onerror = rej; fr.readAsDataURL(b.type ? b : new Blob([b], { type: "video/mp4" })); });
      else pageErr = "ไฟล์เล็ก " + b.size + " B";
    } catch (e) { pageErr = e.message; /* the background fetches it */ }
    if (!dataUrl) log("ดึงวิดีโอในหน้าไม่ได้ (" + (pageErr || "?") + ") — ให้ส่วนขยายโหลดแทน…");
    const r = await chrome.runtime.sendMessage({ cmd: "flowVideo", jobId: job.id, url: dataUrl ? "" : new URL(src, location.href).href, dataUrl, pageErr });
    if (r?.error) throw new Error("ส่งวิดีโอไม่สำเร็จ: " + r.error);
    log("✅ ใส่คลิปคนให้สินค้าแล้ว — กลับไปหน้าทำคลิปได้เลย", "ok");
  }
  // "Return silent videos" (top-right ⚙️ Settings menu: Sound on hover / Return silent videos / … switches).
  // The clip page mutes Flow's sound anyway, and audio is what fails ("Audio generation failed") → keep it ON.
  // label of a switch's own row: nearest ancestor with more text than the switch, never one holding another switch
  const rowText = (el) => {
    const own = txt(el);
    for (let c = el.parentElement, i = 0; c && i < 5; c = c.parentElement, i++) {
      if (c.querySelectorAll(SWITCHES).length > 1) break;
      if (txt(c).length > own.length) return txt(c);
    }
    return el.getAttribute("aria-label") || own;
  };
  const SWITCHES = '[role="switch"], [role="menuitemcheckbox"], [role="checkbox"], input[type="checkbox"], button[aria-checked], button[aria-pressed]';
  const swOn = (el) => el.checked === true || el.getAttribute("aria-checked") === "true" || el.getAttribute("aria-pressed") === "true";
  async function closeMenus() {
    esc(); await sleep(300);
    document.querySelector(".cdk-overlay-backdrop")?.click(); await sleep(300);
  }
  async function ensureSilent(opener) {
    const find = () => [...document.querySelectorAll(SWITCHES)].filter(visible).find(el => /return silent videos|silent video|วิดีโอ.*ไม่มีเสียง/i.test(rowText(el)));
    let sw = find();
    if (!sw) {
      const btn = opener || document.querySelector('button[aria-label="Settings"]');
      if (!btn) return log("⚠️ หาปุ่มตั้งค่า (⚙️) ไม่เจอ", "err"), false;
      btn.click();
      sw = await waitFor(find, 4000);
    }
    if (!sw) { saveSnap("silent-settings"); await closeMenus(); log('⚠️ หาสวิตช์ "Return silent videos" ไม่เจอ (เก็บข้อมูลหน้าไว้แล้ว)', "err"); return false; }
    if (!swOn(sw)) { sw.click(); await sleep(700); }
    const ok = swOn(sw);
    await closeMenus();
    if (find()) await closeMenus();
    log(ok ? '🔇 เปิด "Return silent videos" แล้ว (ได้วิดีโอไม่มีเสียง เราใช้เสียงพากย์เอง)' : '⚠️ เปิด "Return silent videos" ไม่สำเร็จ', ok ? "ok" : "err");
    return ok;
  }
  async function silentRetry(tile) {
    log("🔇 Flow สร้างเสียงไม่ผ่าน → ตั้งให้ได้วิดีโอแบบไม่มีเสียง แล้วลองใหม่…");
    const link = [...tile.querySelectorAll("button, a")].find(b => visible(b) && /^settings$/i.test(txt(b)));
    await ensureSilent(link);
    const failed = () => /Audio generation failed/i.test(txt(tile)) && tile.isConnected;
    for (let k = 0; k < 3 && failed(); k++) {
      const retry = [...tile.querySelectorAll('button[aria-label="Retry"]')].find(visible);
      if (!retry) break;
      retry.click();
      await waitFor(() => !failed(), 6000, 500);
    }
    if (failed()) throw new Error('กด Retry ไม่ติด — กดปุ่มลองใหม่ (↻) ในการ์ดที่ขึ้น Failed เอง');
    log("🚀 ลองเจนใหม่แบบไม่มีเสียง", "ok");
  }
  async function waitVideo(job, before, beforeText) {
    log("⏳ รอ Flow เจนวิดีโอ (ปกติ 1–3 นาที)…");
    const end = Date.now() + 15 * 60e3;
    let retried = false;
    while (Date.now() < end) {
      await sleep(3000);
      const now = txt(document.body);
      const audioTile = !retried && [...document.querySelectorAll("flow-grid-tile-container, [role=group]")].find(t => visible(t) && /Audio generation failed/i.test(txt(t)));
      if (audioTile) { retried = true; await silentRetry(audioTile); beforeText = txt(document.body); continue; }
      const cnt = (t) => (t.match(new RegExp(FAIL_RE.source, "gi")) || []).length;
      if (cnt(now) > cnt(beforeText)) {
        const hit = now.match(FAIL_RE)[0];
        // "This result was blocked because it may include a prominent person" = real people (e.g. child models) in the photos
        if (/blocked|prominent/i.test(hit)) throw new Error("[person] Flow บล็อกเพราะรูปอ้างอิงมีหน้าคนจริง (เช่น เด็ก/นายแบบ) — ไม่เสียเครดิต");
        if (/credit|เครดิต/i.test(hit)) throw new Error("[credits] เครดิต Flow วันนี้หมดแล้ว");
        throw new Error(`Flow แจ้งว่า "${hit}" — ลองเปลี่ยนคำสั่ง/รูป หรือรอเครดิตพรุ่งนี้`);
      }
      const v = [...document.querySelectorAll("video")].find(x => { const s = vidSrc(x); return s && !before.has(s); });
      if (v) { await sleep(2500); return vidSrc(v); }
    }
    throw new Error("รอวิดีโอเกิน 15 นาที");
  }
  async function generate() {
    const go = await waitFor(() => { const b = document.querySelector('[aria-label="Start generation"]'); return b && !b.disabled && b.getAttribute("aria-disabled") !== "true" ? b : null; }, 30000);
    if (!go) {
      if (/not enough credits|out of credits|insufficient credits|no credits|เครดิตไม่พอ|เครดิตหมด/i.test(txt(document.body))) throw new Error("[credits] เครดิต Flow วันนี้หมดแล้ว");
      log('⚠️ ปุ่ม "Start generation" ยังกดไม่ได้ — ตรวจแล้วกดเอง (ระบบรอรับวิดีโอให้)', "err"); return false;
    }
    go.click();
    log("🚀 เริ่มเจนวิดีโอแล้ว", "ok");
    return true;
  }

  async function run(job) {
    log(`งาน: ${(job.title || "สินค้า").slice(0, 50)} · รูป ${job.images.length} รูป`);
    try {
      await openProject();
      await setSettings(job);
      await ensureSilent();
      let added = 0;
      if (!job.images.length) log("ไม่ใส่รูป — สร้างจากคำสั่งอย่างเดียว");
      else if (job.mode === "frames") {
        if (await setFirstFrame(job.images[0])) { added = 1; log("ใส่รูปสินค้าเป็นภาพแรกแล้ว ✓", "ok"); }
        else { log("⚠️ ใช้โหมดภาพแรกไม่ได้ — สลับไปใช้ Ingredients", "err"); await switchToIngredients(); }
      }
      if (!added && job.images.length) { await uploadImages(job.images); added = await addIngredients(job.images); }
      if (!added && job.images.length) throw new Error("ใส่รูปสินค้าไม่สำเร็จ");
      if (!(await typePrompt(job.prompt))) throw new Error("ใส่ prompt ไม่สำเร็จ");
      const before = allSrcs(), beforeText = txt(document.body);
      if (job.autoGenerate) await generate();
      else log('พร้อมแล้ว — ตรวจรูป + prompt แล้วกด → (Start generation) เอง ระบบรอรับวิดีโอให้', "ok");
      await sendVideo(job, await waitVideo(job, before, beforeText));
    } catch (e) {
      log("❌ " + e.message.replace(/^\[\w+\] /, "") + (/\[credits\]/.test(e.message) ? " → ระบบจะไปทำต่อที่ Kling ให้" : "") + " (เก็บข้อมูลหน้าไว้ที่ Downloads/AutoPostClips/flow-debug แล้ว)", "err");
      saveSnap("error");
      chrome.runtime.sendMessage({ cmd: "flowVideo", jobId: job.id, error: e.message }).catch(() => {});
    } finally { document.documentElement.dataset.apBlockFile = "0"; }
  }
  // 🐞 page snapshot for fixing this script when Flow changes: every visible control (tag, role, aria-label, text,
  // state, rect) → background saves Downloads/AutoPostClips/flow-debug/<time>-<tag>.json
  function snapshot(tag) {
    const out = [];
    const sel = 'button, a, input, textarea, select, [role], [aria-label], [contenteditable="true"], video, img';
    for (const el of document.querySelectorAll(sel)) {
      if (!visible(el) || out.length > 600) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 4 || r.height < 4) continue;
      out.push({ tag: el.tagName.toLowerCase(), role: el.getAttribute("role") || "", aria: el.getAttribute("aria-label") || "",
        text: txt(el).slice(0, 70), type: el.type || "", ce: el.isContentEditable || undefined,
        state: ["aria-checked", "aria-selected", "aria-expanded", "aria-pressed", "aria-haspopup", "disabled", "data-state"].map(a => el.hasAttribute(a) ? a.replace("aria-", "") + "=" + el.getAttribute(a) : "").filter(Boolean).join(" ") || undefined,
        cls: String(el.className?.baseVal ?? el.className ?? "").split(/\s+/).slice(0, 3).join(" "), src: (el.currentSrc || el.src || "").slice(0, 90) || undefined,
        r: [r.x, r.y, r.width, r.height].map(Math.round) });
    }
    return { tag, url: location.href, at: new Date().toISOString(), w: innerWidth, h: innerHeight, n: out.length, els: out };
  }
  const saveSnap = (tag) => chrome.runtime.sendMessage({ cmd: "flowDebug", tag, json: JSON.stringify(snapshot(tag)) }).catch(() => {});
  function addDebugButton() {
    if (document.getElementById("apFlowDbg")) return;
    const b = document.createElement("button");
    b.id = "apFlowDbg"; b.textContent = "🐞 เก็บข้อมูลหน้า Flow"; let n = 0;
    Object.assign(b.style, { position: "fixed", right: "16px", bottom: "16px", zIndex: 2147483646, background: "#334155", color: "#fff", border: "0",
      borderRadius: "18px", padding: "8px 14px", font: "600 12px sans-serif", cursor: "pointer", opacity: ".9" });
    b.title = "บันทึกโครงหน้าจอ Flow ตอนนี้ (ไม่มีรหัสผ่าน/คุกกี้) ไว้ที่ Downloads/AutoPostClips/flow-debug ให้ผู้ช่วยแก้ระบบ";
    b.onclick = async () => { n++; await saveSnap("manual" + n); b.textContent = `✅ เก็บแล้ว ${n} ครั้ง`; setTimeout(() => (b.textContent = "🐞 เก็บข้อมูลหน้า Flow"), 2500); };
    document.body.appendChild(b);
  }
  setInterval(addDebugButton, 2000);

  // manual fallback: a button that sends the video playing on screen to the product of the last job
  function addButton() {
    if (document.getElementById("apToClip") || !/\/project\//.test(location.pathname)) return;
    const b = document.createElement("button");
    b.id = "apToClip";
    b.textContent = "📥 ส่งวิดีโอนี้เข้า AutoPost";
    Object.assign(b.style, { position: "fixed", left: "16px", bottom: "16px", zIndex: 2147483646, background: "#ee4d2d", color: "#fff", border: "0",
      borderRadius: "22px", padding: "10px 16px", font: "600 13px sans-serif", cursor: "pointer", boxShadow: "0 6px 18px rgba(0,0,0,.4)" });
    b.title = "เปิด/เล่นวิดีโอที่ต้องการก่อน แล้วกดปุ่มนี้ — คลิปจะไปอยู่กับสินค้าล่าสุดที่ส่งมาจากหน้าทำคลิป";
    b.onclick = async () => {
      const area = (v) => { const r = v.getBoundingClientRect(); return r.width * r.height; };
      const vids = [...document.querySelectorAll("video")].filter(v => visible(v) && vidSrc(v));
      const v = vids.find(x => !x.paused && area(x) > 20000) || vids.sort((a, c) => area(c) - area(a))[0];
      if (!v) { b.textContent = "⚠️ เปิดวิดีโอที่ต้องการก่อน"; setTimeout(() => (b.textContent = "📥 ส่งวิดีโอนี้เข้า AutoPost"), 3000); return; }
      const { apFlowLast } = await chrome.storage.local.get("apFlowLast");
      if (!apFlowLast) { b.textContent = "⚠️ ส่งงานจากหน้าทำคลิปก่อน"; return; }
      b.disabled = true; b.textContent = "⏳ กำลังส่ง…";
      try { await sendVideo({ id: apFlowLast.id }, vidSrc(v)); b.textContent = "✅ ส่งแล้ว: " + (apFlowLast.title || "").slice(0, 20); }
      catch (e) { b.textContent = "❌ " + e.message; }
      b.disabled = false;
      setTimeout(() => (b.textContent = "📥 ส่งวิดีโอนี้เข้า AutoPost"), 5000);
    };
    document.body.appendChild(b);
  }
  setInterval(addButton, 2000);

  (async () => {
    const { apFlowJob } = await chrome.storage.local.get("apFlowJob");
    if (!apFlowJob || Date.now() - apFlowJob.at > 5 * 60e3) return;
    await chrome.storage.local.remove("apFlowJob");   // claim it so other tabs don't repeat it
    await waitFor(() => document.body, 10000);
    await sleep(1500);
    run(apFlowJob);
  })();
})();
