// Runs in the page's own world on affiliate.shopee.co.th (document_start).
// Watches the JSON the portal loads (product offer lists) and keeps every product that carries a
// commission rate in window.__apsOffers, so the side panel can list them sorted by commission.
(() => {
  if (window.__apsHooked) return;
  window.__apsHooked = true;
  const store = (window.__apsOffers = window.__apsOffers || {});

  const pick = (o, re) => { for (const k in o) if (re.test(k) && o[k] != null && o[k] !== "") return o[k]; };
  const pct = (v) => {                      // "12%", 0.12, 12, 1200 (basis points ×100) → 12
    if (v == null) return 0;
    let n = parseFloat(String(v).replace(/[%,\s]/g, ""));
    if (!isFinite(n)) return 0;
    if (/%/.test(String(v))) return n;
    if (n > 0 && n <= 1) return +(n * 100).toFixed(2);
    if (n > 100) return +(n / 100).toFixed(2);
    return n;
  };
  const money = (v) => {                    // Shopee internal prices are ×100000
    let n = parseFloat(String(v ?? "").replace(/[^\d.]/g, ""));
    if (!isFinite(n)) return 0;
    if (n >= 1e5 && Number.isInteger(n)) n /= 1e5;
    return +n.toFixed(2);
  };

  function take(raw) {
    // Offer lists often nest the item card one level down: flatten one level (own keys win)
    const o = { ...raw };
    for (const k in raw) {
      const v = raw[k];
      if (v && typeof v === "object" && !Array.isArray(v)) for (const kk in v) if (!(kk in o)) o[kk] = v[kk];
    }
    const id = pick(o, /^(item_?id|itemid)$/i);
    const rate = pick(o, /commission_?rate|comm_?rate/i);
    if (!id || rate == null) return;
    const shop = pick(o, /^(shop_?id|shopid)$/i) || "";
    const name = pick(o, /^(name|item_?name|product_?name|title)$/i) || (o.item_basic && o.item_basic.name) || "";
    if (!name) return;
    let img = pick(o, /^(image|image_?url|img|cover)$/i) || "";
    if (Array.isArray(img)) img = img[0] || "";
    if (img && !/^https?:/.test(img)) img = "https://down-th.img.susercontent.com/file/" + img;
    const price = money(pick(o, /^(price|price_?min|min_?price|sale_?price)$/i));
    const r = pct(rate);
    let comm = money(pick(o, /^(commission|commission_?amount|est.*commission|max_?commission)$/i));
    if (!comm || comm === r) comm = price && r ? +(price * r / 100).toFixed(2) : 0;
    const link = pick(o, /^(offer_?link|short_?link|aff.*link|link)$/i) || "";
    store[id] = {
      site: "Shopee", title: String(name).slice(0, 200),
      url: shop ? `https://shopee.co.th/product/${shop}/${id}` : `https://shopee.co.th/product/0/${id}`,
      price: price ? String(price) : "",
      sold: parseInt(pick(o, /^(sold|sales|historical_?sold|item_?sold)$/i)) || 0,
      rating: parseFloat(pick(o, /^(rating|rating_?star|item_?rating)$/i)) || 0,
      images: img ? [img] : [], commRate: r, commission: comm,
      link: /^https?:\/\/(s\.shopee|shope\.ee)/.test(link) ? link : "", at: Date.now()
    };
  }
  function walk(x, depth) {
    if (!x || depth > 8) return;
    if (Array.isArray(x)) { x.forEach(v => walk(v, depth + 1)); return; }
    if (typeof x !== "object") return;
    take(x);
    for (const k in x) if (x[k] && typeof x[k] === "object") walk(x[k], depth + 1);
  }
  const feed = (text) => {
    if (!text || text.length > 5e6 || !/commission/i.test(text)) return;
    try { walk(JSON.parse(text), 0); } catch (e) {}
  };

  const F = window.fetch;
  window.fetch = async function (...a) {
    const res = await F.apply(this, a);
    try { res.clone().text().then(feed, () => {}); } catch (e) {}
    return res;
  };
  const open = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (...a) {
    this.addEventListener("load", () => {
      try { if (!this.responseType || this.responseType === "text") feed(this.responseText); else if (this.responseType === "json") feed(JSON.stringify(this.response)); } catch (e) {}
    });
    return open.apply(this, a);
  };
})();

