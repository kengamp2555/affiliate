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

  async function openProject() {
    if (promptBox()) return;
    const btn = await waitFor(() => byText("button", /New project|โปรเจกต์ใหม่/i) || document.querySelector('button[aria-label*="New project" i]'), 25000);
    if (!btn) throw new Error('หาปุ่ม "New project" ไม่เจอ (ล็อกอิน Google ใน Flow แล้วหรือยัง?)');
    btn.click();
    log("สร้างโปรเจกต์ใหม่…");
    if (!(await waitFor(promptBox, 30000))) throw new Error("เปิดโปรเจกต์ใหม่ไม่สำเร็จ");
    await sleep(1500);
  }
  const MODELS = { "veo-lite": { name: /Veo 3\.1\s*-?\s*Lite|Veo.*Lite/i, label: "Veo 3.1 Lite" }, "veo-fast": { name: /Veo.*Fast/i, label: "Veo Fast" } };
  async function chooseModel(model) {
    const m = MODELS[model] || MODELS["veo-lite"];
    const btn = document.querySelector('[aria-label="Select model family"]');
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
    await chooseModel(job.model);
    const want = [/^\S*\s*Video$/i, job.mode === "frames" ? /Frames$/i : /Ingredients$/i, /9:16$/, /^x1$/i];
    for (const re of want) {
      const b = [...document.querySelectorAll('button[role="radio"]')].find(x => visible(x) && re.test(txt(x)));
      if (!b) { log(`⚠️ ไม่พบตัวเลือก ${re.source}`, "err"); continue; }
      if (b.getAttribute("aria-checked") !== "true") { b.click(); await sleep(500); }
    }
    const credits = (txt(document.body).match(/Generating will use (\d+) credits/i) || [])[1];
    if (credits) log(`เจน 1 คลิปใช้ ${credits} เครดิต`);
    log("โมเดล: " + txt(document.querySelector('[aria-label="Select model family"]')).replace(/arrow_drop_down/, "").trim());
    trigger.click();
    await sleep(500); esc(); await sleep(400);
  }
  let pickerOpener = () => document.querySelector('[aria-label="Add ingredients to the prompt box"]');
  async function openPicker() {
    if (pickerOpen()) return true;
    const add = pickerOpener();
    if (!add) throw new Error("หาปุ่มเพิ่มรูปในช่อง prompt ไม่เจอ");
    add.click();
    return !!(await waitFor(pickerOpen, 8000));
  }
  function composer() {
    let c = promptBox();
    for (let i = 0; i < 8 && c && !c.querySelector('[aria-label="Start generation"]'); i++) c = c.parentElement;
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
    pickerOpener = () => document.querySelector('[aria-label="Add ingredients to the prompt box"]');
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
  const FAIL_RE = /generation failed|failed to generate|couldn'?t generate|could not generate|might violate|violates? our|not enough credits|out of credits|insufficient credits|สร้างไม่สำเร็จ|เครดิตไม่พอ/i;
  async function sendVideo(job, src) {
    log("📥 ได้วิดีโอแล้ว กำลังส่งเข้า AutoPost Studio…");
    let dataUrl = "";
    if (src.startsWith("blob:") || new URL(src, location.href).origin === location.origin) try {
      const b = await (await fetch(src, { credentials: "include" })).blob();
      if (b.size > 10000) dataUrl = await new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.onerror = rej; fr.readAsDataURL(b.type ? b : new Blob([b], { type: "video/mp4" })); });
    } catch (e) { /* the background fetches it */ }
    const r = await chrome.runtime.sendMessage({ cmd: "flowVideo", jobId: job.id, url: dataUrl ? "" : new URL(src, location.href).href, dataUrl });
    if (r?.error) throw new Error("ส่งวิดีโอไม่สำเร็จ: " + r.error);
    log("✅ ใส่คลิปคนให้สินค้าแล้ว — กลับไปหน้าทำคลิปได้เลย", "ok");
  }
  async function waitVideo(job, before, beforeText) {
    log("⏳ รอ Flow เจนวิดีโอ (ปกติ 1–3 นาที)…");
    const end = Date.now() + 15 * 60e3;
    while (Date.now() < end) {
      await sleep(3000);
      const now = txt(document.body);
      const cnt = (t) => (t.match(new RegExp(FAIL_RE.source, "gi")) || []).length;
      if (cnt(now) > cnt(beforeText)) throw new Error(`Flow แจ้งว่า "${now.match(FAIL_RE)[0]}" — ลองเปลี่ยนคำสั่ง/รูป หรือรอเครดิตพรุ่งนี้`);
      const v = [...document.querySelectorAll("video")].find(x => { const s = vidSrc(x); return s && !before.has(s); });
      if (v) { await sleep(2500); return vidSrc(v); }
    }
    throw new Error("รอวิดีโอเกิน 15 นาที");
  }
  async function generate() {
    const go = await waitFor(() => { const b = document.querySelector('[aria-label="Start generation"]'); return b && !b.disabled && b.getAttribute("aria-disabled") !== "true" ? b : null; }, 30000);
    if (!go) { log('⚠️ ปุ่ม "Start generation" ยังกดไม่ได้ — ตรวจแล้วกดเอง (ระบบรอรับวิดีโอให้)', "err"); return false; }
    go.click();
    log("🚀 เริ่มเจนวิดีโอแล้ว", "ok");
    return true;
  }

  async function run(job) {
    log(`งาน: ${(job.title || "สินค้า").slice(0, 50)} · รูป ${job.images.length} รูป`);
    try {
      await openProject();
      await setSettings(job);
      let added = 0;
      if (job.mode === "frames") {
        if (await setFirstFrame(job.images[0])) { added = 1; log("ใส่รูปสินค้าเป็นภาพแรกแล้ว ✓", "ok"); }
        else { log("⚠️ ใช้โหมดภาพแรกไม่ได้ — สลับไปใช้ Ingredients", "err"); await switchToIngredients(); }
      }
      if (!added) { await uploadImages(job.images); added = await addIngredients(job.images); }
      if (!added) throw new Error("ใส่รูปสินค้าไม่สำเร็จ");
      if (!(await typePrompt(job.prompt))) throw new Error("ใส่ prompt ไม่สำเร็จ");
      const before = allSrcs(), beforeText = txt(document.body);
      if (job.autoGenerate) await generate();
      else log('พร้อมแล้ว — ตรวจรูป + prompt แล้วกด → (Start generation) เอง ระบบรอรับวิดีโอให้', "ok");
      await sendVideo(job, await waitVideo(job, before, beforeText));
    } catch (e) {
      log("❌ " + e.message, "err");
      chrome.runtime.sendMessage({ cmd: "flowVideo", jobId: job.id, error: e.message }).catch(() => {});
    } finally { document.documentElement.dataset.apBlockFile = "0"; }
  }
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
