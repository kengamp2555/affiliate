// ➕ "เข้าคลัง" button on every product card of affiliate.shopee.co.th "ข้อเสนอ ผลิตภัณฑ์" (next to "เอา ลิงก์").
// Click → the card is marked (data-ap-pick) → background affAddCard reads it with affSearchInPage (grab.js, "marked"
// mode, gets its link) and adds it to the product list. Buttons of products already in the list show "✓ ในคลัง".
(() => {
  const LINK_RE = /^เอา\s*ลิงก์$|^get\s*link$/i;
  const norm = (s) => String(s || "").replace(/\s+/g, " ").trim().toLowerCase();
  let titles = [];
  const loadTitles = () => chrome.storage.local.get("products").then(({ products = [] }) => {
    titles = products.map(p => norm(p.title).slice(0, 28)).filter(t => t.length >= 8);
    refresh();
  });
  // the card around a "เอา ลิงก์" button: climb until the box shows a price and exactly one commission label
  function cardOf(el) {
    let c = el;
    for (let i = 0; i < 12 && c.parentElement; i++) {
      const up = c.parentElement, t = up.innerText || "";
      if ((t.match(/อัตราค่าคอม|commission rate/gi) || []).length > 1) break;
      c = up;
      if (/฿/.test(t) && /อัตราค่าคอม|commission rate/i.test(t) && up.querySelector("img")) break;
    }
    return c;
  }
  const inList = (card) => { const t = norm(card.innerText); return titles.some(x => t.includes(x)); };
  function setState(b, st, text) {
    b.dataset.st = st;
    b.textContent = text || { add: "➕ เข้าคลัง", busy: "⏳ กำลังเพิ่ม…", done: "✓ ในคลัง", err: "⚠️ ลองใหม่" }[st];
    b.style.cssText = "margin-right:6px;padding:3px 9px;border-radius:4px;font-size:13px;cursor:pointer;white-space:nowrap;" +
      (st === "done" ? "border:1px solid #16a34a;background:#16a34a;color:#fff" :
       st === "err" ? "border:1px solid #dc2626;background:#fff;color:#dc2626" :
       "border:1px solid #7c3aed;background:#7c3aed;color:#fff");
    b.disabled = st === "busy";
  }
  function refresh() {
    for (const b of document.querySelectorAll("button.ap-add")) {
      if (b.dataset.st === "busy") continue;
      const done = inList(cardOf(b));
      if (done && b.dataset.st !== "done") setState(b, "done");
      if (!done && b.dataset.st === "done") setState(b, "add");
    }
  }
  function addButtons() {
    const links = [...document.querySelectorAll("button, a, span, div")]
      .filter(el => el.children.length <= 1 && LINK_RE.test((el.innerText || "").trim()))
      .map(el => el.closest("button, a") || el)
      .filter((el, i, a) => a.indexOf(el) === i && !a.some(o => o !== el && el.contains(o)));
    let added = false;
    for (const l of links) {
      if (l.previousElementSibling?.classList.contains("ap-add")) continue;
      const b = document.createElement("button");
      b.type = "button"; b.className = "ap-add"; b.title = "เพิ่มสินค้านี้เข้าคลัง AutoPost (พร้อมลิงก์ Affiliate)";
      setState(b, inList(cardOf(l)) ? "done" : "add");
      b.addEventListener("click", (e) => { e.preventDefault(); e.stopPropagation(); addCard(b); }, true);
      l.insertAdjacentElement("beforebegin", b);
      added = true;
    }
    return added;
  }
  async function addCard(b) {
    if (b.dataset.st === "busy") return;
    if (b.dataset.st === "done" && !confirm("สินค้านี้อยู่ในคลังแล้ว เพิ่มอีกครั้ง?")) return;
    setState(b, "busy");
    b.setAttribute("data-ap-pick", "1");
    let r;
    try { r = await chrome.runtime.sendMessage({ cmd: "affAddCard" }); } catch (e) { r = { error: String(e.message || e) }; }
    b.removeAttribute("data-ap-pick");
    if (r?.error) { setState(b, "err"); b.title = r.error; return; }
    await loadTitles();
    setState(b, "done", r?.dup ? "✓ มีแล้ว" : r?.noLink ? "✓ ในคลัง (ไม่มีลิงก์)" : "✓ ในคลัง");
  }
  let t = null;
  new MutationObserver(() => { clearTimeout(t); t = setTimeout(addButtons, 300); }).observe(document.documentElement, { childList: true, subtree: true });
  chrome.storage.onChanged.addListener((ch, area) => { if (area === "local" && ch.products) loadTitles(); });
  loadTitles(); addButtons();
})();
