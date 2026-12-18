// Runs inside facebook.com/reels/create (injected by background postFacebook).
// Attaches the clip file to the upload box, then puts the caption into the description box when it appears.
// opts: {link, linkName, addProduct, autoPost, aiLabel, background}
//   aiLabel → switch on Facebook's "AI info / made with AI" label (the clip's voice, script and presenter are AI)
//   addProduct → press "ถัดไป", open "เพิ่มสินค้า" and add the affiliate link; autoPost → also press "โพสต์".
async function fbAttachClipInPage(b64, mime, filename, text, opts = {}) {
  // tell the extension how it went (shown as a Chrome notification when the link didn't get in)
  const steps = [];
  const log = (t) => steps.push(new Date().toTimeString().slice(0, 8) + " " + t);
  const report = (r) => { log("END " + JSON.stringify(r)); try { chrome.runtime?.sendMessage?.({ cmd: "fbResult", addProduct: !!opts.addProduct, ...r }); } catch (e) {} return r; };
  const sleep = (ms) => new Promise(r => setTimeout(r, ms));
  const visible = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };

  // Helper box (top-right) with status + the caption to copy
  document.getElementById("aps-fb")?.remove();
  const box = document.createElement("div");
  box.id = "aps-fb";
  box.style.cssText = "position:fixed;top:70px;right:16px;z-index:2147483647;width:300px;background:#fff;color:#1c1e21;border:2px solid #7c3aed;border-radius:12px;box-shadow:0 8px 30px #0004;font:13px/1.45 system-ui,sans-serif;padding:10px";
  box.innerHTML = `<div style="display:flex;justify-content:space-between;align-items:center"><b style="color:#7c3aed">AutoPost Studio</b><span id="aps-x" style="cursor:pointer;padding:0 4px">✕</span></div>
    <div id="aps-st" style="margin:6px 0">⏳ กำลังแนบคลิป…</div>
    <textarea id="aps-cap" style="width:100%;height:90px;font:12px system-ui;border:1px solid #ccc;border-radius:6px;padding:4px;box-sizing:border-box"></textarea>
    <button id="aps-copy" style="margin-top:4px;width:100%;padding:6px;border:0;border-radius:6px;background:#7c3aed;color:#fff;font-weight:600;cursor:pointer">📋 คัดลอกแคปชัน</button>
    <button id="aps-dbg" style="margin-top:4px;width:100%;padding:4px;border:1px solid #ccc;border-radius:6px;background:#fff;color:#555;font-size:12px;cursor:pointer">🐞 คัดลอกข้อมูลดีบัก (ส่งให้ผู้พัฒนา)</button>`;
  document.body.appendChild(box);
  box.querySelector("#aps-cap").value = text;
  box.querySelector("#aps-x").onclick = () => box.remove();
  box.querySelector("#aps-dbg").onclick = async (e) => { await navigator.clipboard.writeText("AutoPost FB debug\n" + steps.join("\n")); e.target.textContent = "✓ คัดลอกแล้ว — วางส่งในแชตได้เลย"; };
  box.querySelector("#aps-copy").onclick = async (e) => { await navigator.clipboard.writeText(text); e.target.textContent = "✓ คัดลอกแล้ว"; };
  const status = (s) => { log("status: " + s.replace(/<[^>]+>/g, "")); const el = box.querySelector("#aps-st"); if (el) el.innerHTML = s; };
  // queue posts (opts.background): the upload runs in a hidden tab, but Facebook stalls the add-product pop-up and
  // "กำลังโพสต์" while hidden → bring the tab up for those steps only (background fbBack returns to the owner's tab)
  // (this isolated-world script sees the real document.hidden; the MAIN-world shim only fools Facebook's code)
  const front = async (why) => {
    if (!opts.background || !document.hidden) return;
    log("front: " + why);
    try { chrome.runtime?.sendMessage?.({ cmd: "fbFront" }); } catch (e) {}
    for (let t = 0; t < 30 && document.hidden; t++) await sleep(200);
    await sleep(600);
    log("front: hidden=" + document.hidden);
  };

  // ---- 🤖 Facebook's AI label: a switch/checkbox whose own row talks about AI info / made or altered with AI ----
  const AI_ROW = /(\bAI\b|เอไอ|ปัญญาประดิษฐ์)/i, AI_WORD = /(label|info|ป้าย|ข้อมูล|made|สร้าง|altered|ดัดแปลง|generated|แก้ไข)/i;
  const SW = '[role="switch"], input[type="checkbox"], [role="checkbox"], [aria-checked]';
  const swText = (el) => {
    const own = (el.innerText || "").trim();
    for (let c = el.parentElement, i = 0; c && i < 6; c = c.parentElement, i++) {
      if (c.querySelectorAll(SW).length > 1) break;
      const t = (c.innerText || "").replace(/\s+/g, " ").trim();
      if (t.length > own.length) return t + " " + (el.getAttribute("aria-label") || "");
    }
    return (el.getAttribute("aria-label") || "") + " " + own;
  };
  const aiSwitch = () => [...document.querySelectorAll(SW)].filter(el => !box.contains(el) && (visible(el) || el.type === "checkbox"))
    .find(el => { const t = swText(el); return AI_ROW.test(t) && AI_WORD.test(t) && t.length < 400; });
  const isOn = (el) => el.checked === true || el.getAttribute("aria-checked") === "true";
  let aiDone = false;
  async function tickAi(secs) {
    if (!opts.aiLabel || aiDone) return aiDone;
    for (let i = 0; i < secs * 2; i++) {
      let sw = aiSwitch();
      if (!sw && i % 6 === 2) {   // the label may sit under a collapsed "advanced / more options" section
        const more = [...document.querySelectorAll('[role="button"], button, [aria-expanded="false"]')].filter(el => visible(el) && !box.contains(el))
          .find(el => /การตั้งค่าขั้นสูง|ตัวเลือกเพิ่มเติม|advanced settings|more options|ป้ายกำกับ ai|ai info|ข้อมูล ai/i.test((el.innerText || el.getAttribute("aria-label") || "").trim()) && (el.innerText || "").length < 60);
        if (more && more.getAttribute("aria-expanded") !== "true") { more.click(); await sleep(800); sw = aiSwitch(); }
      }
      if (sw) {
        log("ai switch: " + JSON.stringify(swText(sw).slice(0, 100)) + " on=" + isOn(sw));
        if (!isOn(sw)) {
          (sw.tagName === "INPUT" ? (sw.closest("label") || sw) : sw).click();
          await sleep(900);
          // a confirm pop-up may follow ("เพิ่ม/ยืนยัน/Add/Confirm")
          const ok = [...document.querySelectorAll('[role="dialog"] [role="button"], [role="dialog"] button')].filter(el => visible(el) && !box.contains(el))
            .find(el => /^(เพิ่ม|ยืนยัน|ตกลง|เปิด|Add|Confirm|OK|Turn on)$/i.test((el.innerText || el.getAttribute("aria-label") || "").trim()));
          if (ok) { ok.click(); await sleep(700); }
        }
        aiDone = isOn(aiSwitch() || sw);
        log("ai label " + (aiDone ? "ON" : "click did not stick"));
        return aiDone;
      }
      await sleep(500);
    }
    log("ai switch not found; switches=" + [...document.querySelectorAll(SW)].filter(visible).slice(0, 12).map(el => JSON.stringify(swText(el).slice(0, 50))).join(" | "));
    return false;
  }
  const aiNote = () => !opts.aiLabel ? "" : aiDone ? "<br>🤖 ติ๊ก <b>ป้ายกำกับ AI</b> ให้แล้ว" : "<br>⚠️ ยังหาปุ่ม <b>ป้ายกำกับ AI</b> ไม่เจอ — ติ๊กเองก่อนโพสต์ (กด 🐞 ส่งข้อมูลให้ผู้พัฒนาได้)";

  // 1) the file
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const file = new File([bytes], filename, { type: mime });
  const dt = new DataTransfer();
  dt.items.add(file);

  let attached = false;
  for (let t = 0; t < 60 && !attached; t++) {
    const input = [...document.querySelectorAll('input[type="file"]')].find(i => /video|mp4|\*/.test(i.accept || "*"));
    if (input) {
      input.files = dt.files;
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.dispatchEvent(new Event("change", { bubbles: true }));
      attached = true;
      break;
    }
    // no input yet: try dropping the file on the upload area
    const zone = [...document.querySelectorAll('[role="main"] div, [role="dialog"] div')]
      .find(d => visible(d) && /ลากและวาง|ลากวิดีโอ|drag and drop|drag videos/i.test(d.textContent || "") && d.children.length < 8);
    if (zone && t > 5) {
      for (const type of ["dragenter", "dragover", "drop"])
        zone.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt }));
      attached = true;
      break;
    }
    await sleep(1000);
  }
  if (!attached) {
    status("⚠️ หาช่องอัปโหลดไม่เจอ — ลากไฟล์คลิปจาก Downloads/AutoPostClips มาวางเอง แล้วกด 📋 คัดลอกแคปชัน");
    return report({ ok: false, error: "no upload input" });
  }
  status("✅ แนบคลิปแล้ว → กด <b>ถัดไป</b> จนถึงหน้าใส่คำอธิบาย ระบบจะใส่แคปชันให้เอง → ตรวจแล้วกด <b>เผยแพร่</b>");

  // 2) caption: wait (up to 10 min) for an empty description box, then type into it once
  let captioned = false;
  for (let t = 0; t < 600 && !captioned; t++) {
    if (!document.body.contains(box)) return report({ ok: false, error: "closed" });
    const tb = [...document.querySelectorAll('[contenteditable="true"][role="textbox"], textarea')]
      .filter(el => el.id !== "aps-cap" && visible(el))
      .find(el => /คำอธิบาย|อธิบาย|describe|description|caption|reel|เขียนอะไร|what's on your mind/i.test(
        (el.getAttribute("aria-label") || "") + " " + (el.getAttribute("aria-placeholder") || "") + " " + (el.placeholder || "") + " " + (el.closest("[aria-label]")?.getAttribute("aria-label") || "")));
    if (tb && !(tb.value || tb.textContent || "").trim()) {
      tb.focus();
      if (tb.tagName === "TEXTAREA") {
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(tb, text);
        tb.dispatchEvent(new Event("input", { bubbles: true }));
      } else {
        document.execCommand("insertText", false, text);
      }
      captioned = true;
      break;
    }
    await sleep(1000);
  }
  if (!captioned) return report({ ok: true, caption: false });
  if (!opts.addProduct) {
    status("✅ ใส่แคปชันแล้ว → กด <b>ถัดไป</b> ตรวจความถูกต้อง แล้วกด <b>โพสต์</b>" + (opts.aiLabel ? "<br>⏳ รอหน้าที่มีปุ่ม ป้ายกำกับ AI แล้วจะติ๊กให้…" : ""));
    if (opts.aiLabel) { await tickAi(600); status("✅ ใส่แคปชันแล้ว → ตรวจแล้วกด <b>โพสต์</b>" + aiNote()); }
    return report({ ok: true, caption: true, aiLabel: aiDone });
  }

  // ---- helpers to find Facebook's buttons by their text ----
  const label = (el) => ((el.innerText || el.textContent || "").trim() || el.getAttribute("aria-label") || "").replace(/\s+/g, " ");
  const disabled = (el) => el.getAttribute("aria-disabled") === "true" || el.disabled || !!el.closest('[aria-disabled="true"]');
  // smallest clickable element whose text equals (or starts with) one of the labels
  const findBtn = (labels, { root = document, starts = false } = {}) => [...root.querySelectorAll('[role="button"], button, [tabindex="0"], a')]
    .filter(el => visible(el) && !box.contains(el))
    .filter(el => { const l = label(el); return labels.some(x => starts ? l.startsWith(x) : l === x); })
    .sort((a, b) => label(a).length - label(b).length)[0];
  const waitFor = async (fn, secs) => { for (let i = 0; i < secs * 2; i++) { const v = fn(); if (v) return v; await sleep(500); } return null; };
  const click = (el) => { el.scrollIntoView({ block: "center" }); el.click(); };
  const typeInto = (input, value) => {
    input.focus();
    if (input.select) input.select();
    if (!document.execCommand("insertText", false, value) || input.value !== value) {
      const proto = input.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto, "value").set.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    }
  };
  const NEXT = ["ถัดไป", "Next"], ADD = ["เพิ่มสินค้า", "Add product", "Add products"], SAVE = ["บันทึก", "Save"],
    POST = ["โพสต์", "Post", "เผยแพร่", "Publish", "แชร์", "Share"];
  const manual = (why) => { status(`⚠️ ${why}<br>ทำต่อเอง: กด <b>ถัดไป</b> → <b>เพิ่มสินค้า</b> → วางลิงก์ (กด 📋 ด้านล่าง) → บันทึก → โพสต์`); addLinkCopy(); return report({ ok: true, caption: true, product: false, error: why }); };
  const addLinkCopy = () => {
    if (!opts.link || box.querySelector("#aps-link")) return;
    const b = document.createElement("button");
    b.id = "aps-link"; b.textContent = "🔗 คัดลอกลิงก์ Affiliate";
    b.style.cssText = "margin-top:4px;width:100%;padding:6px;border:1px solid #7c3aed;border-radius:6px;background:#fff;color:#7c3aed;font-weight:600;cursor:pointer";
    b.onclick = async () => { await navigator.clipboard.writeText(opts.link); b.textContent = "✓ คัดลอกลิงก์แล้ว"; };
    box.appendChild(b);
  };

  // 3) "ถัดไป" until the share/settings step shows "เพิ่มสินค้า" (the upload must finish first)
  status("⏳ รออัปโหลดเสร็จ แล้วจะกด <b>ถัดไป</b> ให้…");
  let add = null;
  for (let step = 0; step < 3 && !add; step++) {
    const next = await waitFor(() => { const b = findBtn(NEXT); return b && !disabled(b) ? b : null; }, 300);
    if (!next) return manual("ปุ่ม ถัดไป ยังกดไม่ได้ (คลิปยังอัปโหลดไม่เสร็จ?)");
    await sleep(800);
    click(next);
    add = await waitFor(() => findBtn(ADD, { starts: true }), 8);
  }
  if (!opts.link) return manual("สินค้านี้ยังไม่มีลิงก์ Affiliate — สร้างลิงก์ในแผงก่อน");
  if (!add) return manual("หาปุ่ม เพิ่มสินค้า ไม่เจอ (บัญชีนี้อาจยังไม่มีฟีเจอร์แอฟฟิลิเอตของ Facebook)");

  // 4) เพิ่มสินค้า → URL + ชื่อลิงก์ → บันทึก
  status("⏳ กำลังเพิ่มลิงก์สินค้าแอฟฟิลิเอต…");
  log("add: " + JSON.stringify(label(add).slice(0, 60)));
  await front("add");
  click(add);
  // The pop-up: find its heading, then the nearest ancestor holding visible text boxes.
  // (Facebook's role=dialog wrapper can report zero size, and the Reels composer itself may be a dialog.)
  const textInputs = (root) => [...root.querySelectorAll("input:not([type=hidden]):not([type=checkbox]):not([type=radio]):not([type=file]), textarea")]
    .filter(i => visible(i) && !box.contains(i));
  const HEAD = /^(เพิ่มสินค้าแอฟฟิลิเอต|เพิ่มลิงก์สินค้า|add affiliate products?|add (a )?product link)$/i;
  const findDlg = () => {
    const heads = [...document.querySelectorAll("h1, h2, h3, span, div")].filter(el => el.children.length <= 1 && HEAD.test((el.innerText || "").trim()) && visible(el));
    for (const h of heads.reverse()) {
      let n = h, first = null;
      for (let i = 0; i < 14 && n; i++, n = n.parentElement) {
        if (!textInputs(n).length) continue;
        first ||= n;
        if (findBtn(SAVE, { root: n })) return n;      // container with the boxes AND the save button
      }
      if (first) return first;
    }
    return [...document.querySelectorAll('[role="dialog"]')].reverse().find(d => /แอฟฟิลิเอต|affiliate/i.test(d.innerText || "") && textInputs(d).length) || null;
  };
  let dlg = await waitFor(findDlg, 12);
  // queue posts run in a background tab: Facebook may only draw this pop-up once the tab is shown →
  // ask the owner to look at the tab (notification), wait for it, then carry on by itself
  if (!dlg && document.hidden) {
    log("dialog: tab hidden, waiting for it to be shown");
    status("⏸ Facebook รอให้เปิดแท็บนี้ก่อนถึงจะแสดงหน้าต่างเพิ่มสินค้า — <b>คลิกแท็บนี้</b> (หรือกดการแจ้งเตือน) แล้วระบบจะทำต่อเอง");
    try { chrome.runtime?.sendMessage?.({ cmd: "fbNeedFocus" }); } catch (e) {}
    for (let t = 0; t < 1800 && document.hidden; t++) await sleep(1000);
    await sleep(1200);
    dlg = findDlg();
    if (!dlg) { const a2 = findBtn(ADD, { starts: true }); if (a2) { log("dialog: re-open add"); click(a2); } dlg = await waitFor(findDlg, 12); }
    if (dlg) status("⏳ กำลังเพิ่มลิงก์สินค้าแอฟฟิลิเอต…");
  }
  if (!dlg) { log("no dialog; dialogs=" + [...document.querySelectorAll('[role="dialog"]')].map(d => JSON.stringify((d.innerText || "").replace(/\s+/g, " ").slice(0, 60))).join(" | ")); return manual("ไม่เจอหน้าต่าง เพิ่มสินค้าแอฟฟิลิเอต"); }
  const inputs = textInputs(dlg);
  log("dialog ok, inputs: " + inputs.map(i => JSON.stringify((i.getAttribute("aria-label") || i.placeholder || i.closest("label")?.innerText || "?").replace(/\s+/g, " ").slice(0, 30))).join(", "));
  const urlIn = inputs.find(i => /\bURL\b/i.test((i.getAttribute("aria-label") || "") + " " + (i.placeholder || "") + " " + (i.closest("label")?.innerText || ""))) || inputs[0];
  if (!urlIn) return manual("ไม่เจอช่อง URL");
  typeInto(urlIn, opts.link);
  await sleep(300);
  if (urlIn.value !== opts.link) { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(urlIn, opts.link); urlIn.dispatchEvent(new Event("input", { bubbles: true })); urlIn.dispatchEvent(new Event("change", { bubbles: true })); }
  log("url value: " + JSON.stringify(urlIn.value));
  const nameIn = inputs.find(i => i !== urlIn);
  if (nameIn && opts.linkName) { await sleep(300); typeInto(nameIn, opts.linkName); }
  const save = await waitFor(() => { const b = findBtn(SAVE, { root: dlg }); return b && !disabled(b) ? b : null; }, 15);
  if (!save) { log("save: " + (findBtn(SAVE, { root: dlg }) ? "disabled" : "not found") + " | " + JSON.stringify((dlg.innerText || "").replace(/\s+/g, " ").slice(0, 200))); return manual("ปุ่ม บันทึก กดไม่ได้ (Facebook อาจไม่รับลิงก์นี้)"); }
  click(save);
  const closed = await waitFor(() => !document.body.contains(dlg) || !visible(dlg), 15);
  if (!closed) return manual("Facebook ยังไม่ปิดหน้าต่างเพิ่มสินค้า — ตรวจข้อความในหน้าต่างนั้น");

  // 4b) 🤖 AI label (on this page, or after one more "ถัดไป" on newer layouts)
  if (opts.aiLabel) {
    status("⏳ กำลังติ๊ก <b>ป้ายกำกับ AI</b>…");
    if (!(await tickAi(6))) {
      const next = findBtn(NEXT);
      if (next && !disabled(next)) { click(next); await sleep(1500); await tickAi(8); }
    }
  }
  // 5) โพสต์ — automatically, or leave it to the owner
  if (!opts.autoPost || (opts.aiLabel && !aiDone)) {
    status("✅ แนบคลิป ใส่แคปชัน และเพิ่มลิงก์สินค้าแล้ว" + aiNote() + "<br>👉 ตรวจตัวอย่าง แล้วกด <b>โพสต์</b> เอง");
    return report({ ok: true, caption: true, product: true, aiLabel: aiDone });
  }
  status("⏳ กำลังกด <b>โพสต์</b>…");
  await sleep(1500);
  const post = await waitFor(() => { const b = findBtn(POST); return b && !disabled(b) ? b : null; }, 60);
  if (!post) return manual("ปุ่ม โพสต์ ยังกดไม่ได้");
  await front("post");
  click(post);
  status("🎉 กดโพสต์แล้ว — รอ Facebook ประมวลผลสักครู่ (อย่าเพิ่งปิดแท็บ)");
  if (opts.background) {
    // stay in front until Facebook has finished "กำลังโพสต์" (in a hidden tab it stalled there / posted a broken video)
    const POSTING = /^(กำลังโพสต์|กำลังแชร์|กำลังอัปโหลด|posting|sharing|uploading)/i;
    const posting = () => [...document.querySelectorAll("span, div, h2")].some(el => el.children.length === 0 && !box.contains(el) && POSTING.test((el.innerText || "").trim()) && visible(el));
    const t0 = Date.now(); let seen = false, quiet = 0;
    while (Date.now() - t0 < 180000) {
      await sleep(1000);
      if (!/\/reels\/create/.test(location.pathname)) { log("posted: left create page"); break; }
      if (posting()) { seen = true; quiet = 0; continue; }
      if (++quiet >= (seen ? 3 : 8)) { log("posted: posting text gone (seen=" + seen + ")"); break; }
    }
    if (Date.now() - t0 >= 180000) log("posted: still posting after 3 min");
    status("🎉 โพสต์แล้ว — กลับไปหน้าที่คุณใช้อยู่");
    try { chrome.runtime?.sendMessage?.({ cmd: "fbBack" }); } catch (e) {}
  }
  return report({ ok: true, caption: true, product: true, posted: true, aiLabel: aiDone });
}
