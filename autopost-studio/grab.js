// Runs inside the product page (injected with chrome.scripting) — must be self-contained.
// Works on Shopee, TikTok Shop, Lazada and any page with JSON-LD / Open Graph product data.
function grabProductInPage() {
  const host = location.hostname;
  const site = /shopee\./.test(host) ? "Shopee"
    : /tiktok\.com$/.test(host) ? "TikTok"
    : /lazada\./.test(host) ? "Lazada" : host.replace(/^www\./, "");
  const meta = (p) => document.querySelector(`meta[property="${p}"], meta[name="${p}"]`)?.content?.trim() || "";
  const text = (el) => (el?.innerText || el?.textContent || "").trim();

  // 1) JSON-LD Product
  let ld = null;
  const walk = (o) => {
    if (!o || ld) return;
    if (Array.isArray(o)) return o.forEach(walk);
    if (typeof o !== "object") return;
    const t = [].concat(o["@type"] || []);
    if (t.includes("Product")) { ld = o; return; }
    if (o["@graph"]) walk(o["@graph"]);
  };
  document.querySelectorAll('script[type="application/ld+json"]').forEach(s => {
    try { walk(JSON.parse(s.textContent)); } catch (e) {}
  });

  // Title
  const h1 = text(document.querySelector("h1"));
  const cleanDocTitle = document.title
    .replace(/\s*[|｜-]\s*(Shopee|Lazada|TikTok)[^|]*$/i, "").trim();
  const title = (ld?.name || (h1.length > 4 ? h1 : "") || meta("og:title") || cleanDocTitle).replace(/\s+/g, " ").trim();

  // Price
  let price = "";
  const offers = ld && [].concat(ld.offers || [])[0];
  if (offers) price = String(offers.price || offers.lowPrice || "");
  if (!price) {
    const zone = (document.querySelector("h1")?.closest("section, main, div[class]")?.parentElement || document.body);
    // first ฿ amount that is not a voucher / minimum spend / commission ("ลด ฿5", "ขั้นต่ำ ฿99")
    const zt = text(zone);
    // look at the text before the ฿ on the same line, or the previous line when it is just "ลด"/"ขั้นต่ำ"…
    const lineBefore = (i) => { const ls = zt.slice(0, i).split("\n"); const cur = ls.pop(); const prev = (ls.pop() || "").trim(); return cur.trim() ? cur : /^(ลด|โค้ด|ส่วนลด|ขั้นต่ำ|ประหยัด|ค่าคอม.*)$/.test(prev) ? prev : ""; };
    const m = [...zt.matchAll(/[฿]\s?([\d,]+(?:\.\d+)?)/g)].find(m => !/ลด|โค้ด|ส่วนลด|ขั้นต่ำ|ประหยัด|คอม|\boff\b|\bmin\b/i.test(lineBefore(m.index)));
    if (m) price = m[1].replace(/,/g, "");
  }

  // Price range + variations + promo tags (the shown price is usually the CHEAPEST option, e.g. "tool only")
  let priceMax = "";
  if (offers?.highPrice && +offers.highPrice > +(offers.lowPrice || price)) { price = String(offers.lowPrice || price); priceMax = String(offers.highPrice); }
  // The box that holds the title, price, option buttons and quantity. Climbing too far (page not fully rendered,
  // "จำนวน" not there yet) reaches boxes with OTHER products' prices and buttons: cap its size, else say so.
  let infoOk = true;
  // big "฿x" elements (≥ 20px): the info box has ONE; more = we climbed into other products' cards
  const bigPrices = (box) => [...box.querySelectorAll("*")].filter(el => /^[฿]\s?[\d,]+(?:\.\d+)?(?:\s*[-–~]\s*[฿]?\s?[\d,]+(?:\.\d+)?)?$/.test(text(el))
    && ![...el.children].some(c => /[฿]/.test(text(c)))
    && parseFloat(getComputedStyle(el).fontSize) >= 20).length;
  const infoBox = (() => {
    let b = document.querySelector("h1");
    const h = b;
    while (b && b.parentElement && b !== document.body && text(b).length < 4000 && !(/จำนวน|Quantity/i.test(text(b)) && /[฿]/.test(text(b)))) {
      if (bigPrices(b.parentElement) > 1) break;          // the parent already holds other products' prices
      b = b.parentElement;
    }
    if (!b || b === document.body || text(b).length >= 4000 || !/จำนวน|Quantity/i.test(text(b))) { infoOk = false; return b && b !== document.body && /[฿]/.test(text(b)) ? b : (h?.parentElement?.parentElement || document.body); }
    return b;
  })();
  const infoText = text(infoBox);
  // The selling price = the BIGGEST "฿x" / "฿x - ฿y" on screen. Not the first ฿ in the text: that can be a
  // shop voucher ("ลด ฿5"), a minimum spend, a crossed-out old price or a commission amount.
  const shown = (() => {
    const NOT_PRICE = /ลด|โค้ด|ส่วนลด|ขั้นต่ำ|ประหยัด|คอม|coin|เหรียญ|voucher|\boff\b|\bmin\b/i;
    let bestEl = null, bestSize = 0;
    for (const el of infoBox.querySelectorAll("*")) {
      const t = text(el);
      if (!/^[฿]\s?[\d,]+(?:\.\d+)?(?:\s*[-–~]\s*[฿]?\s?[\d,]+(?:\.\d+)?)?$/.test(t)) continue;
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height) continue;
      let ctx = el.parentElement, bad = false;
      for (let i = 0; i < 2 && ctx && ctx !== infoBox; i++, ctx = ctx.parentElement) {
        const ct = text(ctx);
        if (ct.length < 40 && NOT_PRICE.test(ct.replace(t, ""))) { bad = true; break; }
      }
      for (let a = el; a && a !== infoBox; a = a.parentElement) if (/line-through/.test(getComputedStyle(a).textDecorationLine)) { bad = true; break; }
      if (bad) continue;
      const size = Math.max(...[el, ...el.querySelectorAll("*")].map(x => parseFloat(getComputedStyle(x).fontSize) || 0));
      if (size > bestSize) { bestSize = size; bestEl = el; }
    }
    return bestEl ? text(bestEl) : "";
  })();
  const range = (shown || infoText).match(/[฿]\s?([\d,]+(?:\.\d+)?)\s*[-–~]\s*[฿]?\s?([\d,]+(?:\.\d+)?)/);
  if (range) {
    const lo = range[1].replace(/,/g, ""), hi = range[2].replace(/,/g, "");
    if (+hi > +lo) { price = lo; priceMax = hi; }
  } else if (shown && !offers) {
    price = shown.replace(/[^\d.]/g, "");
  }
  const NOT_OPTION = /^(เพิ่มไปยังรถเข็น|ซื้อสินค้า|ซื้อเลย|add to cart|buy now|chat|แชท|ติดตาม|follow|ดูร้านค้า|[-+−]|\d+|ดูแผน.*|.*รีวิว.*|favorite.*|increase|decrease|เพิ่มจำนวน|ลดจำนวน)$/i;
  const variants = [...new Set([...infoBox.querySelectorAll("button[aria-label], button.product-variation, [role=radio]")]
    .map(el => (el.getAttribute("aria-label") || text(el)).replace(/\s+/g, " ").trim())
    .filter(t => t && t.length <= 60 && !NOT_OPTION.test(t) && !/[฿]/.test(t)))].slice(0, 20);
  const promo = {
    freeShip: /ส่งฟรี|free shipping/i.test(infoText),
    codes: [...new Set((infoText.split("\n").filter(l => !/ซื้อ\s*\d|ล่าช้า|late/i.test(l)).join("\n").match(/(?:โค้ด|ส่วนลด|ลด)\s*(?:[฿]\s?[\d,]+|\d+\s?%)/g) || []).map(s => s.replace(/\s+/g, " ")))].slice(0, 6)
  };
  // a price equal to a voucher amount is the voucher, not the price: use the next ฿ amount of the info box instead
  const voucherAmt = new Set(promo.codes.map(c => (c.match(/[฿]\s?([\d,]+)/) || [])[1]?.replace(/,/g, "")).filter(Boolean));
  const priceSuspect = !!price && voucherAmt.has(String(+price)) && !offers;
  if (priceSuspect) {
    const alt = [...infoText.matchAll(/[฿]\s?([\d,]+(?:\.\d+)?)/g)].map(m => m[1].replace(/,/g, ""))
      .find(v => !voucherAmt.has(String(+v)) && +v > 0);
    price = alt || "";
    if (priceMax && !(+priceMax > +price)) priceMax = "";
  }

  // Description: JSON-LD → description heading on page → meta
  let desc = (ld?.description || "").trim();
  if (desc.length < 20) {
    const heads = [...document.querySelectorAll("h2, h3, div, span")].filter(el =>
      el.children.length === 0 &&
      /^(รายละเอียดสินค้า|product description|description|รายละเอียด)$/i.test(el.textContent.trim()));
    for (const h of heads) {
      let box = h.parentElement;
      for (let i = 0; i < 3 && box && text(box).length < 40; i++) box = box.parentElement;
      const t = text(box).replace(h.textContent, "").trim();
      if (t.length > 20) { desc = t; break; }
    }
  }
  if (!desc) desc = meta("og:description") || meta("description");
  desc = desc.replace(/\n{3,}/g, "\n\n").slice(0, 1500);

  // Images: JSON-LD → og:image → large <img> near the top of the page
  const imgs = [];
  const add = (u) => {
    if (!u || typeof u !== "string") return;
    if (u.startsWith("//")) u = "https:" + u;
    if (!/^https?:/.test(u)) return;
    if (site === "Shopee") u = u.replace(/_tn(?=$|[@?])/, "").replace(/@resize_[^?]*/, "");
    if (!imgs.includes(u)) imgs.push(u);
  };
  [].concat(ld?.image || []).forEach(i => add(typeof i === "string" ? i : i?.url));
  add(meta("og:image"));
  // Shopee gallery: the thumbnails next to the main photo (small, near the top of the page) = this product's own photos
  if (site === "Shopee") [...document.images]
    .filter(i => { const r = i.getBoundingClientRect(); return r.top + scrollY < 950 && r.width >= 40 && /susercontent\.com\/file\//.test(i.currentSrc || i.src); })
    .forEach(i => add(i.currentSrc || i.src));
  [...document.images]
    .filter(i => i.naturalWidth >= 300 && i.naturalHeight >= 300)
    .filter(i => !/avatar|logo|icon|sprite|emoji/i.test(i.currentSrc || i.src))
    .sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top)
    .slice(0, 12)
    .forEach(i => add(i.currentSrc || i.src));

  // Shop name (best effort)
  const shop = (ld?.brand && (ld.brand.name || ld.brand)) || meta("og:site_name") || "";

  return {
    site, title, price, priceMax, priceSuspect, variants: infoOk ? variants : undefined, infoOk, promo, desc,
    priceDebug: { ld: offers ? [offers.price, offers.lowPrice, offers.highPrice].filter(Boolean).join("/") : "", shown, at: location.pathname.slice(0, 60) }, shop: typeof shop === "string" ? shop : "",
    url: location.href.split("#")[0], images: imgs.slice(0, 9), allImages: imgs.slice(0, 24),
    ok: !!title && !/^(shopee|lazada|tiktok)/i.test(title)
  };
}

// Runs inside a listing page (search results, category, shop page, flash sale…).
// Scrolls a few times to load more, then reads every product card it can find.
async function scanListingInPage(scrolls) {
  const sleep = (ms) => new Promise(r => setTimeout(r, ms));
  for (let i = 0; i < (scrolls || 0); i++) {
    window.scrollBy(0, innerHeight * 1.5);
    await sleep(900);
  }
  const host = location.hostname;
  const site = /shopee\./.test(host) ? "Shopee" : /tiktok\.com$/.test(host) ? "TikTok" : /lazada\./.test(host) ? "Lazada" : host;
  const isProduct = (href) =>
    /-i\.\d+\.\d+|\/product\/\d+\/\d+/.test(href) ||                 // Shopee
    /\/products\/[^?]*-i\d+(-s\d+)?\.html/.test(href) ||               // Lazada
    /\/(view\/product|shop\/pdp|product)\/[\w-]*\d{6,}/.test(href);   // TikTok Shop

  // "ขายแล้ว 1.2พัน ชิ้น", "1.2k sold", "ขายได้ 10k+"
  const num = (s, unit) => {
    let n = parseFloat(String(s).replace(/,/g, ""));
    if (isNaN(n)) return 0;
    const u = (unit || "").toLowerCase();
    if (u === "k" || u === "พัน") n *= 1e3;
    else if (u === "หมื่น") n *= 1e4;
    else if (u === "แสน") n *= 1e5;
    else if (u === "m" || u === "ล้าน") n *= 1e6;
    return Math.round(n);
  };
  const soldOf = (t) => {
    let m = /(?:ขายแล้ว|ขายได้|ขาย)\s*([\d.,]+)\s*(พัน|หมื่น|แสน|ล้าน|k|m)?/i.exec(t)
         || /([\d.,]+)\s*(k|m)?\+?\s*(?:sold|ชิ้น)/i.exec(t);
    return m ? num(m[1], m[2]) : 0;
  };

  const seen = new Map();
  document.querySelectorAll("a[href]").forEach(a => {
    const href = a.href;
    if (!isProduct(href)) return;
    const key = href.split("?")[0];
    // The card: the link itself, or a parent that also holds price text
    let card = a;
    for (let i = 0; i < 4 && card.parentElement && !/[฿]/.test(card.innerText || ""); i++) card = card.parentElement;
    const text = (card.innerText || "").trim();
    if (!text) return;
    const img = card.querySelector("img");
    const lines = text.split("\n").map(s => s.trim()).filter(Boolean);
    const title = (img?.alt && img.alt.length > 8 ? img.alt : "") ||
      lines.filter(l => !/[฿%]|ขาย|sold|^\d|โค้ด|ส่งฟรี|mall|preferred/i.test(l)).sort((x, y) => y.length - x.length)[0] || "";
    if (title.length < 6) return;
    const pm = /[฿]\s*([\d,]+(?:\.\d+)?)/.exec(text);
    const rm = /(?:^|\s)([1-5][.,]\d)(?:\s|$|★)/.exec(text);
    const item = {
      site, title: title.replace(/\s+/g, " ").slice(0, 200), url: key,
      price: pm ? pm[1].replace(/,/g, "") : "",
      sold: soldOf(text), rating: rm ? parseFloat(rm[1].replace(",", ".")) : 0,
      images: img ? [img.currentSrc || img.src].filter(u => /^https?:/.test(u)) : []
    };
    const old = seen.get(key);
    if (!old || item.sold > old.sold) seen.set(key, item);
  });
  return [...seen.values()];
}

// Runs in the MAIN world of affiliate.shopee.co.th: returns what aff-hook.js collected
// (scrolls first so the portal loads more offers).
async function readAffOffersInPage(scrolls) {
  const sleep = (ms) => new Promise(r => setTimeout(r, ms));
  for (let i = 0; i < (scrolls || 0); i++) {
    window.scrollBy(0, innerHeight * 1.5);
    document.querySelector("main, [class*=content], [class*=Content]")?.scrollBy?.(0, innerHeight * 1.5);
    await sleep(1200);
  }
  return { hooked: !!window.__apsHooked, items: Object.values(window.__apsOffers || {}) };
}

// Runs in the MAIN world of affiliate.shopee.co.th/offer/product_offer.
// Types the keyword into the page's own search box, presses ค้นหา, then reads the product cards
// (commission %, price, sold) page by page using the page's pagination. Optionally clicks
// "เอา ลิงก์" on each card to read the affiliate link from the popup.
async function affSearchInPage(keyword, pages, getLinks, onlyChecked) {
  const sleep = (ms) => new Promise(r => setTimeout(r, ms));
  // ⏹ the side panel's stop button sets window.__apStop (background "affStop") → return what was read so far
  window.__apStop = false;
  const stopped = () => window.__apStop === true;
  const vis = (el) => el && el.offsetParent !== null;
  const setVal = (el, v) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(el, v);
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  };
  const btnByText = (re, root) => [...(root || document).querySelectorAll("button, [role=button], a")]
    .find(b => vis(b) && re.test((b.innerText || "").replace(/\s/g, "")));
  const num = (s, unit) => {
    let n = parseFloat(String(s).replace(/,/g, ""));
    if (isNaN(n)) return 0;
    n *= { "พัน": 1e3, "หมื่น": 1e4, "แสน": 1e5, "ล้าน": 1e6, k: 1e3, K: 1e3, m: 1e6, M: 1e6 }[unit] || 1;
    return Math.round(n);
  };
  const norm = (t) => String(t || "").replace(/\s+/g, " ").trim().toLowerCase();

  // Cards = the smallest box around each "อัตราค่าคอมมิชชั่น" label that also holds an image and a price
  function cards() {
    const labels = [...document.querySelectorAll("div, span, p")]
      .filter(el => el.children.length === 0 && /อัตราค่าคอม|commission rate/i.test(el.textContent));
    const out = [];
    // a product picture, not the small "Xtra"/"Mall" label images (ItemCard__label…svg) that sit next to the price
    const realPic = (el) => [...el.querySelectorAll("img")].some(i => !/label|icon|badge|logo|flag|frame/i.test(i.className + " " + (i.currentSrc || i.src)) && !/\.svg(\?|$)/i.test(i.currentSrc || i.src))
      || !!el.querySelector("[style*='background-image']");
    for (const l of labels) {
      // the portal's card root (BEM "ItemCard"), else climb until the box has a price and a product picture
      let c = l.closest('[class~="ItemCard"], [class^="ItemCard "], [class$=" ItemCard"]');
      if (!c) {
        c = l;
        for (let i = 0; i < 10 && c && !(realPic(c) && /฿/.test(c.innerText || "")); i++) {
          const up = c.parentElement;
          if (!up || labels.filter(x => up.contains(x)).length > 1) break;   // never swallow a neighbouring card
          c = up;
        }
      }
      if (c && !out.includes(c)) out.push(c);
    }
    return out;
  }
  const signature = () => cards().slice(0, 3).map(c => (c.innerText || "").slice(0, 40)).join("|");
  async function waitChange(before, ms) {
    for (let t = 0; t < ms; t += 300) {
      await sleep(300);
      const s = signature();
      if (s && s !== before) { await sleep(600); return true; }
    }
    return false;
  }
  const hook = Object.values(window.__apsOffers || {});
  function readCard(c) {
    const text = c.innerText || "";
    const lines = text.split("\n").map(s => s.trim()).filter(Boolean);
    const rate = /อัตราค่าคอม[^\d]*([\d.]+)\s*%/.exec(text) || /commission rate[^\d]*([\d.]+)\s*%/i.exec(text);
    // first ฿ amount that is not a commission / discount figure ("ค่าคอม ฿5", "ลด ฿10")
    const price = [...text.matchAll(/฿\s*([\d,]+(?:\.\d+)?)/g)].find(m => !/คอม|commission|ลด|off|ประหยัด/i.test(text.slice(Math.max(0, m.index - 20), m.index)));
    const sold = /ขายได้\s*([\d.,]+)\s*(พัน|หมื่น|แสน|ล้าน|k|m)?/i.exec(text) || /([\d.,]+)\s*(k|m)?\+?\s*sold/i.exec(text);
    const title = lines.filter(l => !/฿|อัตราค่าคอม|ขายได้|EXTRA\s*COMM|เอา\s*ลิงก์|เข้าคลัง|ในคลัง|มีแล้ว|ลองใหม่|^ลด$|^\d+%$|^mall$|ร้านแนะนำ|commission|sold|get link/i.test(l))
      .sort((a, b) => b.length - a.length)[0] || "";
    // Real product image: lazy-loaded pictures keep their URL in data-src until scrolled into view;
    // the placeholder / promo frame is the same picture on many cards (commonSrc), so skip it.
    const imgs = [...c.querySelectorAll("img")].map(i => ({ i, src: srcOf(i) })).filter(x => /^https?:/.test(x.src));
    for (const u of seen.get(c) || []) if (!imgs.some(x => x.src === u)) imgs.push({ i: { className: "" }, src: u });
    const ok = imgs.filter(x => !commonSrc.has(x.src) && !/frame|overlay|label|badge|logo|icon|placeholder|default/i.test((x.i.className || "") + x.src));
    const b = best.get(c);
    const pickImg = (b && !commonSrc.has(b) && { src: b }) || ok.find(x => /\/file\//.test(x.src)) || ok[0];
    if (!debug.img) debug.img = imgs.map(x => `${Math.round(x.i.getBoundingClientRect?.().width || 0)}px ${x.i.className} ${commonSrc.has(x.src) ? "[common] " : ""}${x.src.slice(0, 120)}`).join(" | ");
    const r = rate ? parseFloat(rate[1]) : 0;
    const p = price ? parseFloat(price[1].replace(/,/g, "")) : 0;
    // Match the page's own data (caught by aff-hook.js) by name → item id → product URL
    const t = norm(title);
    const h = t && hook.find(x => norm(x.title) === t || (t.length > 15 && norm(x.title).startsWith(t.slice(0, 30))));
    return {
      site: "Shopee", title, price: p ? String(p) : "",
      sold: sold ? num(sold[1], sold[2]) : 0, rating: h?.rating || 0,
      commRate: r, commission: p && r ? +(p * r / 100).toFixed(2) : 0,
      extra: /EXTRA\s*COMM/i.test(text),
      images: pickImg ? [pickImg.src] : (h?.images || []),
      url: h?.url || "", link: h?.link || "", _card: c
    };
  }
  async function linkFor(c) {
    const b = btnByText(/^เอาลิงก์$|^getlink$/i, c);
    if (!b) return "";
    b.click();
    let link = "";
    for (let t = 0; t < 8000 && !link; t += 300) {
      await sleep(300);
      // Any visible popup (not its close button) that shows an s.shopee.co.th link
      const boxes = [...document.querySelectorAll(".ant-modal, .ant-modal-content, [role=dialog], [class*=modal], [class*=Modal], [class*=popup], [class*=drawer]")]
        .filter(el => vis(el) && !/close/i.test(el.className || ""));
      for (const box of boxes) {
        const vals = [...box.querySelectorAll("textarea, input")].map(i => i.value).concat(box.innerText || "");
        for (const v of vals) { const m = /https?:\/\/(?:s\.shopee\.co\.th|shope\.ee)\/[\w-]+/.exec(v || ""); if (m) { link = m[0]; break; } }
        if (link) break;
      }
    }
    const close = [...document.querySelectorAll(".ant-modal-close, [aria-label=Close], [aria-label=close]")].filter(vis).pop();
    if (close) close.click(); else document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await sleep(400);
    return link;
  }

  const debug = {};
  const srcOf = (i) => {
    const ds = i.getAttribute("data-src") || i.getAttribute("data-original") || i.getAttribute("data-lazy") || "";
    const cur = i.currentSrc || i.src || "";
    return (/^https?:/.test(ds) && (!/^https?:/.test(cur) || cur === ds || commonSrc.has(cur))) ? ds : cur;
  };
  let commonSrc = new Set();
  const seen = new Map();   // card → picture URLs seen while it was on screen (some pages unload pictures off-screen)
  const cardPics = (c) => [...c.querySelectorAll("img")].map(srcOf)
    .concat([...c.querySelectorAll("[style*='background-image']")].map(e => (/url\(["']?([^"')]+)/.exec(e.style.backgroundImage) || [])[1] || ""))
    .filter(u => /^https?:/.test(u));
  let placeholders = new Set();   // pictures shown on many cards at once = lazy-load placeholder / frame
  const picOk = (i) => i.complete && i.naturalWidth >= 100 && !placeholders.has(i.currentSrc || i.src) && !placeholders.has(srcOf(i));
  const loaded = (c) => [...c.querySelectorAll("img")].some(picOk);
  const okUrl = (u) => /^https?:|^data:image\//.test(u || "");
  // Biggest loaded picture of the card. Pictures that are not web addresses (blob:/data:) are copied into a small JPEG.
  function bestPic(c) {
    const im = [...c.querySelectorAll("img")].filter(picOk)
      .sort((a, b) => b.getBoundingClientRect().width * b.getBoundingClientRect().height - a.getBoundingClientRect().width * a.getBoundingClientRect().height)[0];
    if (!im) return "";
    const src = srcOf(im) || im.currentSrc || im.src;
    if (/^https?:/.test(src)) return src;
    try {
      const k = Math.min(1, 240 / Math.max(im.naturalWidth, im.naturalHeight));
      const cv = document.createElement("canvas");
      cv.width = Math.round(im.naturalWidth * k); cv.height = Math.round(im.naturalHeight * k);
      cv.getContext("2d").drawImage(im, 0, 0, cv.width, cv.height);
      return cv.toDataURL("image/jpeg", 0.8);
    } catch (e) { return ""; }
  }
  const best = new Map();
  // Scroll every card into view, wait until a picture has loaded (≤1.2 s), remember what it showed
  async function loadImages(only) {             // only = just these cards (➕ เข้าคลัง: no scrolling through the page)
    const list = cards();
    const tally = new Map();
    const countPics = () => { tally.clear(); for (const c of list) new Set([...c.querySelectorAll("img")].map(i => i.currentSrc || i.src)).forEach(u => tally.set(u, (tally.get(u) || 0) + 1));
      placeholders = new Set([...placeholders, ...[...tally].filter(([u, n]) => n >= 3).map(([u]) => u)]); };
    countPics();
    for (const [n, c] of (only || list).entries()) {
      if (stopped()) break;
      if (n % 4 === 3) countPics();
      c.scrollIntoView({ block: only ? "nearest" : "center" });
      for (let t = 0; t < 12 && !loaded(c); t++) await sleep(100);
      seen.set(c, [...new Set([...(seen.get(c) || []), ...cardPics(c)])]);
      const b = bestPic(c);
      if (b) best.set(c, b);
    }
    if (!debug.cards) debug.cards = list.slice(0, 2).map(c => [...c.querySelectorAll("img")].map(i =>
      `<img ${i.className} ${i.naturalWidth}x${i.naturalHeight} done=${i.complete} src=${(i.currentSrc || i.src || "").slice(0, 90)} attrs=${[...i.attributes].map(a => a.name).join(",")}>`).join(" ") +
      " best=" + (best.get(c) || "-").slice(0, 60)).join(" || ");
    await sleep(300);
    const count = new Map();
    for (const c of list) {
      const all = [...new Set([...(seen.get(c) || []), ...cardPics(c)])];
      seen.set(c, all);
      all.forEach(u => count.set(u, (count.get(u) || 0) + 1));
    }
    commonSrc = new Set([...count].filter(([u, n]) => n >= 3).map(([u]) => u));
  }
  // Page-number button "n" in the pager under the cards (works whatever the pager's class names are)
  function pageButton(n) {
    const list = cards();
    const lastTop = list.length ? list[list.length - 1].getBoundingClientRect().top + scrollY : 0;
    const cands = [...document.querySelectorAll("li, button, a, span, div")].filter(el => {
      if (!vis(el) || (el.innerText || "").trim() !== String(n)) return false;
      if ([...el.children].some(ch => (ch.innerText || "").trim() === String(n))) return false;   // take the innermost
      const r = el.getBoundingClientRect();
      if (r.top + scrollY < lastTop || r.width > 80) return false;                                  // below the cards, small
      const box = el.parentElement?.parentElement || el.parentElement;
      return box && new RegExp("(^|\\D)" + (n - 1) + "(\\D|$)").test(box.innerText || "");     // next to the previous number
    });
    const el = cands.pop();
    return el ? (el.closest("li, button, a") || el) : null;
  }
  function pagerDebug() {
    const el = [...document.querySelectorAll("ul, nav, div")].filter(e => vis(e) && /^\s*[<‹]?\s*1\s*2\s*3/.test((e.innerText || "").replace(/\n/g, " "))).pop();
    return el ? el.outerHTML.replace(/\s+/g, " ").slice(0, 1200) : "pager not found";
  }

  // 1) Search
  if (keyword != null) {
    const input = [...document.querySelectorAll("input")].find(i => vis(i) && /ค้นหา|search/i.test(i.placeholder || ""));
    if (!input) return { error: "หาช่องค้นหาในหน้า Shopee Affiliate ไม่เจอ" };
    const before = signature();
    input.focus();
    setVal(input, keyword);
    await sleep(200);
    const go = btnByText(/^ค้นหา$|^search$/i);
    if (go) go.click();
    else input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", keyCode: 13, bubbles: true }));
    await waitChange(before, 10000);
  }
  for (let t = 0; t < 10000 && !cards().length && !stopped(); t += 300) await sleep(300);
  if (stopped()) return { items: [], pagesRead: 0, stopped: true, debug };
  if (!cards().length) return { error: "ไม่เจอการ์ดสินค้าในหน้านี้ (ลองคำค้นอื่น)" };
  if (pages === 0) return { items: [], searched: true, count: cards().length };   // search only: the owner ticks cards himself

  // ✅ only the cards the owner ticked on the portal page itself (the card's own checkbox), current page only
  // onlyChecked "marked" = the cards whose ➕ เข้าคลัง button (aff-cards.js) was pressed
  const isTicked = onlyChecked === "marked" ? (c) => !!c.querySelector("[data-ap-pick]")
    : (c) => !!c.querySelector('input[type=checkbox]:checked, .ant-checkbox-checked, .ant-checkbox-wrapper-checked, [role=checkbox][aria-checked=true]');
  if (onlyChecked) {
    const picked = cards().filter(isTicked);
    if (!picked.length && onlyChecked === "marked") return { items: [], pagesRead: 1, picked: 0 };
    if (!picked.length) return { error: "ยังไม่ได้ติ๊กสินค้าในหน้า ข้อเสนอ ผลิตภัณฑ์ — ติ๊ก ☑️ ที่การ์ดสินค้าที่ต้องการก่อน แล้วกดปุ่มนี้ใหม่", noneTicked: true };
    await loadImages(onlyChecked === "marked" ? picked : null);
    const out = [];
    for (const c of cards().filter(isTicked)) {
      c.querySelectorAll("[data-ap-pick]").forEach(b => b.removeAttribute("data-ap-pick"));   // a later ➕ run skips it
      const it = readCard(c);
      if (!it.title) continue;
      if (getLinks && !it.link && !stopped()) it.link = await linkFor(c);
      delete it._card;
      if (!it.url) it.url = it.link || "aff:" + it.title;
      out.push(it);
    }
    return { items: out, pagesRead: 1, picked: picked.length, stopped: stopped(), debug };
  }

  // 2) Read N pages
  const items = new Map();
  let read = 0;
  for (let pg = 0; pg < Math.max(1, pages || 1) && !stopped(); pg++) {
    await loadImages();
    for (const c of cards()) {               // reading a card is quick: still read this page after a stop
      const it = readCard(c);
      if (!it.title) continue;
      if (getLinks && !it.link && !stopped()) it.link = await linkFor(c);   // the slow part: skipped after a stop
      delete it._card;
      if (!it.url) it.url = it.link || "aff:" + it.title;
      items.set(it.url, it);
    }
    read++;
    if (pg === (pages || 1) - 1 || stopped()) break;
    const target = pageButton(pg + 2);
    if (!target) { debug.pager = pagerDebug(); break; }
    const before = signature();
    target.scrollIntoView({ block: "center" });
    for (const t of ["pointerdown", "mousedown", "pointerup", "mouseup"]) target.dispatchEvent(new MouseEvent(t, { bubbles: true }));
    target.click();
    if (!(await waitChange(before, 12000))) { debug.pager = "no change after clicking page " + (pg + 2) + " · " + pagerDebug(); break; }
    window.scrollTo(0, 0);
  }
  return { items: [...items.values()], pagesRead: read, stopped: stopped(), debug };
}

// Background price check only (grabUrl): the price on screen is the price of the SELECTED option, so click every
// option button and keep the cheapest / dearest price seen. Self-contained (injected with chrome.scripting).
async function probeVariantPricesInPage() {
  const text = (el) => (el?.innerText || el?.textContent || "").trim();
  const sleep = (ms) => new Promise(r => setTimeout(r, ms));
  let box = document.querySelector("h1");
  while (box && box.parentElement && box !== document.body && text(box).length < 4000 && !(/จำนวน|Quantity/i.test(text(box)) && /[฿]/.test(text(box)))) box = box.parentElement;
  if (!box || box === document.body || text(box).length >= 4000) return { n: 0 };
  const big = [...box.querySelectorAll("*")].filter(el => /^[฿]\s?[\d,]+/.test(text(el)) && ![...el.children].some(c => /[฿]/.test(text(c))) && parseFloat(getComputedStyle(el).fontSize) >= 20).length;
  if (big > 1) return { n: 0 };                         // not the info box: other products' prices are in it
  const NOT_PRICE = /ลด|โค้ด|ส่วนลด|ขั้นต่ำ|ประหยัด|คอม|coin|เหรียญ|voucher|\boff\b|\bmin\b/i;
  const PRICE = /^[฿]\s?[\d,]+(?:\.\d+)?(?:\s*[-–~]\s*[฿]?\s?[\d,]+(?:\.\d+)?)?$/;
  const shownPrices = () => {
    let bestEl = null, bestSize = 0;
    for (const el of box.querySelectorAll("*")) {
      const t = text(el);
      if (!PRICE.test(t)) continue;
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height) continue;
      let ctx = el.parentElement, bad = false;
      for (let i = 0; i < 2 && ctx && ctx !== box; i++, ctx = ctx.parentElement) {
        const ct = text(ctx);
        if (ct.length < 40 && NOT_PRICE.test(ct.replace(t, ""))) { bad = true; break; }
      }
      for (let a = el; a && a !== box; a = a.parentElement) if (/line-through/.test(getComputedStyle(a).textDecorationLine)) { bad = true; break; }
      if (bad) continue;
      const size = Math.max(...[el, ...el.querySelectorAll("*")].map(x => parseFloat(getComputedStyle(x).fontSize) || 0));
      if (size > bestSize) { bestSize = size; bestEl = el; }
    }
    return bestEl ? [...text(bestEl).matchAll(/[\d,]+(?:\.\d+)?/g)].map(m => +m[0].replace(/,/g, "")).filter(v => v > 0) : [];
  };
  const NOT_OPTION = /^(เพิ่มไปยังรถเข็น|ซื้อสินค้า|ซื้อเลย|add to cart|buy now|chat|แชท|ติดตาม|follow|ดูร้านค้า|[-+−]|\d+|ดูแผน.*|.*รีวิว.*|favorite.*)$/i;
  const DANGER = /รถเข็น|ซื้อ|cart|buy|แชท|chat|ติดตาม|follow|แชร์|share|favorite|ถูกใจ|รายงาน|report|increase|decrease|เพิ่ม|ลด/i;
  const btns = [...box.querySelectorAll("button[aria-label], button.product-variation, [role=radio]")].filter(el => {
    const t = (el.getAttribute("aria-label") || text(el)).replace(/\s+/g, " ").trim();
    return t && t.length <= 60 && !NOT_OPTION.test(t) && !DANGER.test(t) && !/[฿]/.test(t)
      && !el.disabled && el.getAttribute("aria-disabled") !== "true" && el.getBoundingClientRect().width > 0;
  }).slice(0, 24);
  const seen = [...shownPrices()];
  const here = location.href;
  for (const b of btns) {
    if (location.href !== here) break;
    b.click();
    await sleep(350);
    seen.push(...shownPrices());
  }
  if (!seen.length) return { n: btns.length };
  return { n: btns.length, lo: Math.min(...seen), hi: Math.max(...seen) };
}
