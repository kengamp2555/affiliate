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
