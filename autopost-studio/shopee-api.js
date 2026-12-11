// Shopee Affiliate Open API (GraphQL). Needs AppID + Secret from affiliate.shopee.co.th → Open API.
// Auth header: SHA256 Credential=<AppID>, Timestamp=<unix>, Signature=sha256(AppID + Timestamp + Payload + Secret)
const SHOPEE_API = "https://open-api.affiliate.shopee.co.th/graphql";
const SORT = { relevance: 1, sold: 2, priceDesc: 3, priceAsc: 4, commission: 5 };

async function sha256Hex(s) {
  const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, "0")).join("");
}

async function shopeeGraphql(query, variables) {
  const { settings = {} } = await chrome.storage.local.get("settings");
  const appId = (settings.shopeeAppId || "").trim(), secret = (settings.shopeeSecret || "").trim();
  if (!appId || !secret) return { error: "ยังไม่ได้ใส่ Shopee Affiliate AppID / Secret (แท็บ ⚙️)" };
  const payload = JSON.stringify({ query, variables });
  const ts = Math.floor(Date.now() / 1000);
  const sig = await sha256Hex(appId + ts + payload + secret);
  let r, j;
  try {
    r = await fetch(SHOPEE_API, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `SHA256 Credential=${appId}, Timestamp=${ts}, Signature=${sig}` },
      body: payload
    });
    j = await r.json();
  } catch (e) {
    return { error: "เชื่อมต่อ Shopee Open API ไม่ได้: " + (e.message || e) };
  }
  if (j?.errors?.length) {
    const e = j.errors[0];
    const code = e.extensions?.code;
    const hint = code === 10020 ? " (AppID/Secret ไม่ถูกต้อง หรือเวลาในเครื่องไม่ตรง)" : code === 10030 ? " (เรียกถี่เกินไป รอสักครู่)" : "";
    return { error: `Shopee API: ${e.message || "error"}${code ? " #" + code : ""}${hint}` };
  }
  if (!r.ok) return { error: `Shopee API ตอบ ${r.status}` };
  return { data: j.data };
}

// keyword: search words ("" = all); sort: key of SORT; page: 1..
async function searchOffers(keyword, sort, page) {
  const query = `query($keyword: String, $sortType: Int, $page: Int, $limit: Int) {
    productOfferV2(keyword: $keyword, sortType: $sortType, page: $page, limit: $limit) {
      nodes { itemId shopId productName imageUrl priceMin priceMax sales ratingStar
              commissionRate commission productLink offerLink shopName }
      pageInfo { page limit hasNextPage }
    }
  }`;
  const r = await shopeeGraphql(query, { keyword: keyword || "", sortType: SORT[sort] || 5, page: page || 1, limit: 50 });
  if (r.error) return r;
  const o = r.data?.productOfferV2 || {};
  const items = (o.nodes || []).map(n => {
    const rate = +(parseFloat(n.commissionRate || 0) * 100).toFixed(2);   // "0.12" → 12
    const price = parseFloat(n.priceMin || n.priceMax || 0) || 0;
    return {
      site: "Shopee", title: n.productName || "", url: `https://shopee.co.th/product/${n.shopId}/${n.itemId}`,
      price: price ? String(price) : "", sold: +n.sales || 0, rating: +n.ratingStar || 0,
      images: n.imageUrl ? [n.imageUrl] : [], shop: n.shopName || "",
      commRate: rate, commission: parseFloat(n.commission) || +(price * rate / 100).toFixed(2),
      link: n.offerLink || ""
    };
  });
  return { items, hasNext: !!o.pageInfo?.hasNextPage };
}
