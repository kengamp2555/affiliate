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
    const m = text(zone).match(/[฿]\s?([\d,]+(?:\.\d+)?)/);
    if (m) price = m[1].replace(/,/g, "");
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
  [...document.images]
    .filter(i => i.naturalWidth >= 300 && i.naturalHeight >= 300)
    .filter(i => !/avatar|logo|icon|sprite|emoji/i.test(i.currentSrc || i.src))
    .sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top)
    .slice(0, 12)
    .forEach(i => add(i.currentSrc || i.src));

  // Shop name (best effort)
  const shop = (ld?.brand && (ld.brand.name || ld.brand)) || meta("og:site_name") || "";

  return {
    site, title, price, desc, shop: typeof shop === "string" ? shop : "",
    url: location.href.split("#")[0], images: imgs.slice(0, 9),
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
