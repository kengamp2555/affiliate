// Runs inside facebook.com/reels/create (injected by background postFacebook).
// Attaches the clip file to the upload box, then puts the caption into the description box when it appears.
// The owner checks and presses "เผยแพร่" (Publish) himself.
async function fbAttachClipInPage(b64, mime, filename, text) {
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
    <button id="aps-copy" style="margin-top:4px;width:100%;padding:6px;border:0;border-radius:6px;background:#7c3aed;color:#fff;font-weight:600;cursor:pointer">📋 คัดลอกแคปชัน</button>`;
  document.body.appendChild(box);
  box.querySelector("#aps-cap").value = text;
  box.querySelector("#aps-x").onclick = () => box.remove();
  box.querySelector("#aps-copy").onclick = async (e) => { await navigator.clipboard.writeText(text); e.target.textContent = "✓ คัดลอกแล้ว"; };
  const status = (s) => { const el = box.querySelector("#aps-st"); if (el) el.innerHTML = s; };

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
    return { ok: false, error: "no upload input" };
  }
  status("✅ แนบคลิปแล้ว → กด <b>ถัดไป</b> จนถึงหน้าใส่คำอธิบาย ระบบจะใส่แคปชันให้เอง → ตรวจแล้วกด <b>เผยแพร่</b>");

  // 2) caption: wait (up to 10 min) for an empty description box, then type into it once
  for (let t = 0; t < 600; t++) {
    if (!document.body.contains(box)) break;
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
      status("✅ ใส่แคปชันแล้ว → ตรวจความถูกต้อง แล้วกด <b>เผยแพร่</b> (Publish)");
      return { ok: true, caption: true };
    }
    await sleep(1000);
  }
  return { ok: true, caption: false };
}
