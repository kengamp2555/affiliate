// Kling AI content script (AutoPost Studio 🧑 presenter clips, used when Google Flow is out of credits or chosen).
// Picks up storage.local apKlingJob: kling.ai/app Generate workspace → product photo as the first frame → prompt → Generate →
// waits for the new video (free queue can be slow) → hands it to the background like Flow ("flowVideo").
// Kling's page is matched by text / input types only; every run that fails (and the 🐞 button) saves a snapshot of
// the visible controls to Downloads/AutoPostClips/flow-debug/*-kling-*.json so this script can be fixed.
(() => {
  if (window.top !== window) return;
  const sleep = (ms) => new Promise(r => setTimeout(r, ms));
  const txt = (el) => (el?.innerText || el?.textContent || "").replace(/\s+/g, " ").trim();
  const visible = (el) => !!(el && el.getClientRects().length);
  const isOff = (b) => b.disabled || b.getAttribute("aria-disabled") === "true" || /disabled/i.test(String(b.className));

  let box;
  function log(msg, kind = "") {
    if (!box) {
      box = document.createElement("div");
      Object.assign(box.style, { position: "fixed", left: "16px", bottom: "70px", zIndex: 2147483647, width: "340px", background: "#1f2328", color: "#fff",
        font: "13px/1.5 sans-serif", padding: "10px 12px", borderRadius: "10px", boxShadow: "0 8px 24px rgba(0,0,0,.4)", maxHeight: "45vh", overflow: "auto" });
      box.innerHTML = '<b style="color:#34d399">🧑 AutoPost Studio → Kling</b><div></div>';
      document.body.appendChild(box);
    }
    const line = document.createElement("div");
    line.textContent = msg;
    if (kind === "err") line.style.color = "#fca5a5";
    if (kind === "ok") line.style.color = "#86efac";
    box.lastChild.appendChild(line);
    box.scrollTop = box.scrollHeight;
    console.log("[AutoPost→Kling]", msg);
  }
  async function waitFor(fn, timeout = 30000, step = 500) {
    const end = Date.now() + timeout;
    while (Date.now() < end) { const v = await fn(); if (v) return v; await sleep(step); }
    return null;
  }
  function dataUrlToFile(img) {
    const [head, b64] = img.dataUrl.split(",");
    const bin = atob(b64), arr = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    return new File([arr], img.name, { type: img.type || head.slice(5, head.indexOf(";")) });
  }
  const CLICKABLE = 'button, [role="button"], a, [role="tab"], [role="radio"], [role="option"], [role="menuitem"], div[class*="btn" i], span[class*="btn" i]';
  const byText = (re, root = document) => [...root.querySelectorAll(CLICKABLE)].filter(visible).find(el => re.test(txt(el)) && txt(el).length < 40);
  const LOGIN_RE = /^(sign in|log in|login|เข้าสู่ระบบ|登录)$/i;
  const CREDIT_RE = /insufficient credits|not enough credits|credits? (are|is) (insufficient|not enough)|out of credits|เครดิตไม่พอ|积分不足|灵感值不足/i;
  const FAIL_RE = /generation failed|failed to generate|violat|sensitive|not compliant|review failed|สร้างไม่สำเร็จ|生成失败/i;
  // Vue/Element-Plus widgets want the whole pointer sequence, not just .click()
  function press(el, x = 0.5, y = 0.5) {
    const b = el.getBoundingClientRect(), o = { bubbles: true, cancelable: true, view: window, clientX: b.x + b.width * x, clientY: b.y + b.height * y };
    for (const tp of ["pointerover", "pointerenter", "mouseover", "pointerdown", "mousedown", "pointerup", "mouseup", "click"])
      el.dispatchEvent(new (tp.startsWith("pointer") ? PointerEvent : MouseEvent)(tp, o));
  }

  // ---------- kling.ai/app (2026 "Generate" workspace, checked on the owner's account) ----------
  // composer: First frame / Last frame slots (.omni-material-pool__material-item.upload, "Click / Drop / Paste"),
  // prompt = tiptap ProseMirror, ".designer-type-selector" = Video Generation, model select, ".video-setting-section"
  // "480p Draft · 5s · 9:16 · 1" (popover: Resolution tabs, Duration slider + number input 3–45, Ratio, Output tabs),
  // button.button-pay "Generate <credits>"; account credits in .point-box; results = article.item__content
  // [data-creation-resource-fly-in-source=<id>] with a <video> on *.klingai.com.
  const editor = () => document.querySelector(".tiptap.ProseMirror, .tiptap, .ProseMirror");
  const genBtn = () => document.querySelector("button.button-pay");
  const firstSlot = () => [...document.querySelectorAll(".omni-material-pool__material-item.upload")].find(e => visible(e) && /first frame|เฟรมแรก|首帧/i.test(txt(e)));
  const poolItems = () => [...document.querySelectorAll(".keyframe-material-select__pool .omni-material-pool__material-item")].filter(visible);
  const credits = () => { const n = parseInt(txt(document.querySelector(".point-box")).replace(/\D/g, ""), 10); return Number.isFinite(n) ? n : null; };
  const cost = () => { const n = parseInt(txt(genBtn()).replace(/\D/g, ""), 10); return Number.isFinite(n) ? n : null; };
  const cardIds = () => new Set([...document.querySelectorAll("article.item__content")].map(a => a.dataset.creationResourceFlyInSource).filter(Boolean));

  async function pageReady() {
    const ok = await waitFor(() => editor() && genBtn(), 45000);
    if (ok) return;
    if (byText(LOGIN_RE)) throw new Error("ยังไม่ได้ล็อกอิน Kling — ล็อกอินที่หน้านี้ก่อน (ครั้งเดียว) แล้วส่งงานใหม่");
    throw new Error("หน้า Kling ยังไม่พร้อม (หาช่องพิมพ์/ปุ่ม Generate ไม่เจอ)");
  }
  async function videoMode() {
    const lab = document.querySelector(".designer-type-selector__label, .designer-type-selector__trigger");
    if (!lab || /video|วิดีโอ|视频/i.test(txt(lab))) return;
    press(lab);
    const it = await waitFor(() => [...document.querySelectorAll(".el-dropdown-menu__item, [role=menuitem], [role=option]")].find(e => visible(e) && /^video generation$|^วิดีโอ|^视频生成/i.test(txt(e))), 4000);
    if (it) { press(it); await sleep(1200); }
    else log("⚠️ เปลี่ยนเป็น Video Generation ไม่ได้ — เลือกเองที่ปุ่มซ้ายล่างของกล่องสร้าง", "err");
  }
  async function uploadImage(img) {
    for (const it of poolItems()) {          // a first frame left from an earlier job → remove it
      press(it); const x = it.querySelector(".close, [class*=close], [class*=delete]");
      if (x) { press(x); await sleep(800); }
    }
    const slot = await waitFor(firstSlot, 10000);
    if (!slot) throw new Error('หาช่อง "First frame" ไม่เจอ');
    const dt = new DataTransfer();
    dt.items.add(dataUrlToFile(img));
    const b = slot.getBoundingClientRect();
    for (const tp of ["dragenter", "dragover", "drop"]) slot.dispatchEvent(new DragEvent(tp, { bubbles: true, cancelable: true, dataTransfer: dt, clientX: b.x + 20, clientY: b.y + 20 }));
    log("อัปโหลดรูปสินค้าเป็นภาพแรก…");
    const ok = await waitFor(() => poolItems().some(it => /^https?:/.test(it.querySelector("img")?.src || "") && !/loading/.test(it.className)), 90000, 800);
    if (!ok) throw new Error("อัปโหลดรูปเข้า First frame ไม่สำเร็จ");
    log("ใส่รูปสินค้าแล้ว ✓", "ok");
  }
  // settings from the clip page #klingQ (job.kq "480-3" default = 12 credits, "480-5" = 20, "1080-3" = 45; Kling has no 720p — the clip is recorded at 720×1280 anyway and loops the video) · 9:16 (with a first frame Kling shows Adaptive) · 1 output
  async function cheapSettings(kq = "480-3") {
    const [res, dur] = String(kq).split("-");
    const sec = document.querySelector(".video-setting-section");
    if (!sec) return log("⚠️ หาแถบตั้งค่าวิดีโอไม่เจอ — ใช้ค่าที่ตั้งไว้", "err");
    const want = (res === "1080" ? "1080p" : "480p") + " · " + (dur || "3") + "s";
    const isSet = (t) => new RegExp("^" + (res === "1080" ? "1080p" : "480p") + "[^·]*· " + (dur || "3") + "s ").test(t);   // "480p Draft · 3s · Adaptive · 1"
    if (isSet(txt(sec)) && / 1$/.test(txt(sec))) return log("ตั้งค่า: " + txt(sec));
    // the popover only shows in a visible tab (owner's run: tab covered → "เปิดตั้งค่าวิดีโอไม่ได้"), but its tabs/input
    // react to events even while hidden (checked live) → use it once it exists in the DOM, shown or not
    const popEl = () => document.querySelector(".video-setting-section__popover");
    press(sec);
    let pop = await waitFor(() => [...document.querySelectorAll(".video-setting-section__popover")].find(visible), 3000);
    if (!pop) { if (!popEl()) { press(sec); await waitFor(popEl, 3000); } pop = popEl(); }
    if (!pop) return log("⚠️ เปิดตั้งค่าวิดีโอไม่ได้ — ใช้ค่าที่ตั้งไว้: " + txt(sec), "err");
    const tab = (re) => [...pop.querySelectorAll(".video-setting-section__tab")].find(x => re.test(txt(x)));
    for (const re of [res === "1080" ? /^1080p/i : /^480p/i, /^9:16$/, /^1$/]) { const x = tab(re); if (x && !/active/.test(x.className)) { press(x); await sleep(500); } }
    const inp = pop.querySelector(".omni-setting-slide__number-input input, input[role=spinbutton]");
    if (inp && inp.value !== (dur || "3")) {
      inp.focus(); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(inp, dur || "3");
      inp.dispatchEvent(new Event("input", { bubbles: true })); inp.dispatchEvent(new Event("change", { bubbles: true })); inp.blur();
    }
    await sleep(900);
    if (visible(pop)) { press(sec); await sleep(400); }
    if (visible(pop)) { document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); press(editor() || document.body); }
    if (!isSet(txt(document.querySelector(".video-setting-section")))) log("⚠️ ตั้งค่าไม่ตรงที่เลือก (" + want + ")", "err");
    log("ตั้งค่า: " + txt(document.querySelector(".video-setting-section")));
  }
  async function typePrompt(prompt) {
    const tb = await waitFor(editor, 15000);
    if (!tb) throw new Error("หาช่องพิมพ์คำสั่งไม่เจอ");
    const text = prompt.slice(0, 2500);
    tb.focus();
    document.execCommand("selectAll", false, null);
    document.execCommand("insertText", false, text);
    await sleep(500);
    const ok = txt(tb).includes(text.slice(0, 30));
    log(ok ? "ใส่คำสั่งแล้ว ✓" : "⚠️ ใส่คำสั่งไม่สำเร็จ — วางเอง (คัดลอกไว้ให้แล้ว)", ok ? "ok" : "err");
    if (!ok) navigator.clipboard?.writeText(text).catch(() => {});
    return ok;
  }
  async function generate() {
    const go = await waitFor(() => { const b = genBtn(); return b && !isOff(b) ? b : null; }, 30000);
    const c = cost(), have = credits();
    if (c != null || have != null) log(`ใช้ ${c ?? "?"} เครดิต · มีอยู่ ${have ?? "?"} เครดิต`);
    if (c != null && have != null && have < c) throw new Error(`[credits] เครดิต Kling วันนี้ไม่พอ (มี ${have} ต้องใช้ ${c})`);
    if (!go) {
      if (CREDIT_RE.test(txt(document.body))) throw new Error("[credits] เครดิต Kling วันนี้หมดแล้ว");
      log('⚠️ ปุ่ม "Generate" ยังกดไม่ได้ — ตรวจแล้วกดเอง (ระบบรอรับวิดีโอให้)', "err");
      return false;
    }
    press(go);
    await sleep(3000);
    if (CREDIT_RE.test(txt(document.body))) throw new Error("[credits] เครดิต Kling วันนี้หมดแล้ว");
    log("🚀 เริ่มเจนวิดีโอแล้ว (แบบฟรีอาจต้องรอคิวนาน)", "ok");
    return true;
  }

  // ---------- the finished video: a NEW result card that holds a playable video ----------
  const vidSrc = (v) => v.currentSrc || v.src || v.querySelector("source")?.src || "";
  // A card that finishes while the tab is open (or hidden) shows only its poster + a play icon (.item-resources__video-icon);
  // its <video> appears after a page load (owner's first real run sat at "รอผลลัพธ์" with the video done) → hover it, and if
  // still nothing, remember the job + card in storage.local apKlingWait and reload; the reloaded page picks the video up.
  const BUSY_RE = /queue|estimated|generating|processing|\d+\s*%|คิว|กำลัง/i;
  const hover = (el) => { const b = el.getBoundingClientRect(), o = { bubbles: true, cancelable: true, view: window, clientX: b.x + b.width / 2, clientY: b.y + b.height / 2 };
    for (const tp of ["pointerover", "pointerenter", "mouseover", "mouseenter", "pointermove", "mousemove"]) el.dispatchEvent(new (tp.startsWith("pointer") ? PointerEvent : MouseEvent)(tp, o)); };
  async function waitVideo(beforeIds, job, cardId = "", reloads = 0, minutes = 45) {
    if (!cardId) log("⏳ รอ Kling เจนวิดีโอ (คิวฟรีอาจ 5–30 นาที — เปิดแท็บนี้ทิ้งไว้ได้)…");
    const end = Date.now() + minutes * 60e3;
    let seen = false, doneNoVid = 0;
    while (Date.now() < end) {
      await sleep(4000);
      const fresh = [...document.querySelectorAll("article.item__content")].filter(a => cardId ? a.dataset.creationResourceFlyInSource === cardId : !beforeIds.has(a.dataset.creationResourceFlyInSource));
      if (fresh.length && !seen && !cardId) { seen = true; log("งานเข้าแล้ว — รอผลลัพธ์…"); }
      for (const a of fresh) {
        const shown = txt(a.querySelector(".item__display") || a);   // the media area only — the card also shows our prompt text
        if (FAIL_RE.test(shown)) throw new Error(`Kling แจ้งว่า "${shown.match(FAIL_RE)[0]}" — ลองเปลี่ยนคำสั่ง/รูป`);
        const v = [...a.querySelectorAll("video")].find(x => /^https?:/.test(vidSrc(x)));
        if (v) { await sleep(1500); return vidSrc(v); }
        if (a.querySelector(".item-resources__video-icon") && !BUSY_RE.test(shown)) {
          hover(a.querySelector(".item-resources") || a);
          if (++doneNoVid >= 3 && reloads < 2) {   // ≤2 reloads per job (in case the card is still busy in a way BUSY_RE misses)
            log("เจนเสร็จแล้ว — โหลดหน้าใหม่เพื่อดึงวิดีโอ…");
            await chrome.storage.local.set({ apKlingWait: { job: { id: job.id, title: job.title || "" }, card: a.dataset.creationResourceFlyInSource, n: reloads + 1, at: Date.now() } });
            location.reload();
            return new Promise(() => {});
          }
        }
      }
    }
    throw new Error(`รอวิดีโอจาก Kling เกิน ${minutes} นาที — ถ้าเจนเสร็จทีหลัง เปิดวิดีโอแล้วกด 📥 ส่งวิดีโอนี้เข้า AutoPost`);
  }
  async function sendVideo(job, src) {
    log("📥 ได้วิดีโอแล้ว กำลังส่งเข้า AutoPost Studio…");
    let dataUrl = "", pageErr = "";
    try {
      const b = await (await fetch(src, { credentials: src.startsWith("blob:") || new URL(src, location.href).origin === location.origin ? "include" : "omit" })).blob();
      if (b.size > 10000) dataUrl = await new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.onerror = rej; fr.readAsDataURL(b.type ? b : new Blob([b], { type: "video/mp4" })); });
      else pageErr = "ไฟล์เล็ก " + b.size + " B";
    } catch (e) { pageErr = e.message; }
    const r = await chrome.runtime.sendMessage({ cmd: "flowVideo", jobId: job.id, url: dataUrl ? "" : new URL(src, location.href).href, dataUrl, pageErr });
    if (r?.error) throw new Error("ส่งวิดีโอไม่สำเร็จ: " + r.error);
    log("✅ ใส่คลิปคนให้สินค้าแล้ว — กลับไปหน้าทำคลิปได้เลย", "ok");
  }

  async function run(job) {
    log(`งาน: ${(job.title || "สินค้า").slice(0, 50)} · รูป ${job.images.length} รูป`);
    let fronted = false;
    try {
      // a hidden/covered tab gets its timers slowed to ~1/min by Chrome (checked live: each step took minutes) → show it while setting up
      if (document.hidden) { fronted = true; await chrome.runtime.sendMessage({ cmd: "fbFront" }).catch(() => {}); }
      await pageReady();
      await videoMode();
      if (job.images.length) await uploadImage(job.images[0]);
      else log("ไม่ใส่รูป — สร้างจากคำสั่งอย่างเดียว");
      if (document.hidden) { fronted = true; await chrome.runtime.sendMessage({ cmd: "fbFront" }).catch(() => {}); await sleep(800); }
      await cheapSettings(job.kq);
      if (!(await typePrompt(job.prompt))) throw new Error("ใส่คำสั่งไม่สำเร็จ");
      const before = cardIds();
      if (job.autoGenerate) await generate();
      else log("พร้อมแล้ว — ตรวจรูป + คำสั่ง แล้วกด Generate เอง ระบบรอรับวิดีโอให้", "ok");
      if (fronted && job.autoGenerate) chrome.runtime.sendMessage({ cmd: "fbBack" }).catch(() => {});
      await sendVideo(job, await waitVideo(before, job));
    } catch (e) {
      log("❌ " + e.message.replace(/^\[\w+\] /, "") + " (เก็บข้อมูลหน้าไว้ที่ Downloads/AutoPostClips/flow-debug แล้ว)", "err");
      saveSnap("kling-error");
      chrome.runtime.sendMessage({ cmd: "flowVideo", jobId: job.id, error: e.message }).catch(() => {});
    }
  }

  // 🐞 snapshot of the visible controls (no passwords/cookies) → Downloads/AutoPostClips/flow-debug
  function snapshot(tag) {
    const out = [];
    const sel = 'button, a, input, textarea, select, [role], [aria-label], [contenteditable="true"], video, img, [class*="btn" i], [class*="upload" i]';
    for (const el of document.querySelectorAll(sel)) {
      if (!visible(el) || out.length > 700) continue;
      const r = el.getBoundingClientRect();
      if ((r.width < 4 || r.height < 4) && el.type !== "file") continue;
      out.push({ tag: el.tagName.toLowerCase(), role: el.getAttribute("role") || "", aria: el.getAttribute("aria-label") || "",
        text: txt(el).slice(0, 70), type: el.type || "", accept: el.accept || undefined, ph: el.getAttribute("placeholder") || undefined, ce: el.isContentEditable || undefined,
        state: ["aria-checked", "aria-selected", "aria-pressed", "disabled", "data-state"].map(a => el.hasAttribute(a) ? a.replace("aria-", "") + "=" + el.getAttribute(a) : "").filter(Boolean).join(" ") || undefined,
        cls: String(el.className?.baseVal ?? el.className ?? "").split(/\s+/).slice(0, 3).join(" "), src: (el.currentSrc || el.src || "").slice(0, 90) || undefined,
        r: [r.x, r.y, r.width, r.height].map(Math.round) });
    }
    return { tag, url: location.href, at: new Date().toISOString(), w: innerWidth, h: innerHeight, n: out.length, els: out };
  }
  const saveSnap = (tag) => chrome.runtime.sendMessage({ cmd: "flowDebug", tag, json: JSON.stringify(snapshot(tag)) }).catch(() => {});
  function addButtons() {
    if (!document.body) return;
    if (!document.getElementById("apKlingDbg")) {
      const b = document.createElement("button");
      b.id = "apKlingDbg"; b.textContent = "🐞 เก็บข้อมูลหน้า Kling"; let n = 0;
      Object.assign(b.style, { position: "fixed", right: "16px", bottom: "16px", zIndex: 2147483646, background: "#334155", color: "#fff", border: "0",
        borderRadius: "18px", padding: "8px 14px", font: "600 12px sans-serif", cursor: "pointer", opacity: ".9" });
      b.onclick = async () => { n++; await saveSnap("kling-manual" + n); b.textContent = `✅ เก็บแล้ว ${n} ครั้ง`; setTimeout(() => (b.textContent = "🐞 เก็บข้อมูลหน้า Kling"), 2500); };
      document.body.appendChild(b);
    }
    if (!document.getElementById("apToClip")) {
      const b = document.createElement("button");
      b.id = "apToClip"; b.textContent = "📥 ส่งวิดีโอนี้เข้า AutoPost";
      Object.assign(b.style, { position: "fixed", left: "16px", bottom: "16px", zIndex: 2147483646, background: "#ee4d2d", color: "#fff", border: "0",
        borderRadius: "22px", padding: "10px 16px", font: "600 13px sans-serif", cursor: "pointer", boxShadow: "0 6px 18px rgba(0,0,0,.4)" });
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
  }
  setInterval(addButtons, 2000);

  (async () => {
    const { apKlingJob, apKlingWait } = await chrome.storage.local.get(["apKlingJob", "apKlingWait"]);
    if (apKlingWait) {                 // reloaded by waitVideo → pick up the finished card's video
      await chrome.storage.local.remove("apKlingWait");
      if (Date.now() - apKlingWait.at < 10 * 60e3) {
        await waitFor(() => document.body, 10000);
        const job = apKlingWait.job;
        log(`งาน: ${(job.title || "สินค้า").slice(0, 50)} · ดึงวิดีโอที่เจนเสร็จ…`);
        try { await sendVideo(job, await waitVideo(new Set(), job, apKlingWait.card, apKlingWait.n || 1)); }
        catch (e) {
          log("❌ " + e.message, "err");
          chrome.runtime.sendMessage({ cmd: "flowVideo", jobId: job.id, error: e.message }).catch(() => {});
        }
        return;
      }
    }
    if (!apKlingJob || Date.now() - apKlingJob.at > 5 * 60e3) return;
    await chrome.storage.local.remove("apKlingJob");   // claim it so other tabs don't repeat it
    await waitFor(() => document.body, 10000);
    await sleep(2500);
    run(apKlingJob);
  })();
})();
