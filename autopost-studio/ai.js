// AI caption writer (runs in the background service worker). Uses Google Gemini API.
const DEFAULT_MODEL = "gemini-3.5-flash-lite";
const RETIRED_MODELS = ["gemini-2.5-flash"];
const PLATFORMS = {
  tiktok:    { name: "TikTok",          max: 2200, tags: "3-5",  style: "สั้น กระชับ ขึ้นต้นด้วย hook แรงๆ 1 บรรทัด ภาษาพูดวัยรุ่น ชวนกดตะกร้า", upload: "https://www.tiktok.com/tiktokstudio/upload" },
  shopee:    { name: "Shopee Video",    max: 150,  tags: "2-4",  style: "สั้นมาก ไม่เกิน 150 ตัวอักษรรวมแฮชแท็ก บอกจุดเด่น 1 ข้อ ชวนกดตะกร้า", upload: "https://seller.shopee.co.th/creator-center/video-upload" },
  facebook:  { name: "Facebook",        max: 1500, tags: "3-6",  style: "เล่าเป็นย่อหน้าสั้นๆ ใช้ bullet อีโมจิ 3-5 ข้อ บอกจุดเด่น ราคา และปิดด้วย call to action พร้อมลิงก์", upload: "https://www.facebook.com/" },
  reels:     { name: "FB/IG Reels",     max: 600,  tags: "4-8",  style: "hook บรรทัดแรก ตามด้วยจุดเด่น 2-3 บรรทัด ชวนกดลิงก์", upload: "https://www.facebook.com/reels/create" },
  x:         { name: "X (Twitter)",     max: 250,  tags: "1-2",  style: "ไม่เกิน 250 ตัวอักษรรวมลิงก์ ประโยคเดียวที่ดึงดูด", upload: "https://x.com/compose/post" },
  threads:   { name: "Threads",         max: 480,  tags: "0-1",  style: "เหมือนเพื่อนบอกต่อ เป็นกันเอง ไม่เกิน 480 ตัวอักษร", upload: "https://www.threads.net/" },
  youtube:   { name: "YouTube Shorts",  max: 900,  tags: "3-5",  style: "บรรทัดแรกเป็นชื่อคลิปไม่เกิน 90 ตัวอักษร (ใส่ #shorts) แล้วตามด้วยคำอธิบายสั้นๆ", upload: "https://studio.youtube.com/" }
};

const TONES = {
  fun: "สนุก เป็นกันเอง ใช้อีโมจิพอดี",
  pro: "น่าเชื่อถือ เน้นข้อมูลจริง สเปก และความคุ้มค่า",
  urgent: "เร่งด่วน กระตุ้นให้รีบซื้อ (โปร ลดราคา ของมีจำกัด) แต่ไม่โกหก",
  review: "เล่าแบบรีวิวจากประสบการณ์ใช้จริง"
};

async function imageToInline(url) {
  try {
    const r = await fetch(url);
    if (!r.ok) return null;
    const blob = await r.blob();
    if (blob.size > 3.5e6 || !/^image\//.test(blob.type)) return null;
    const buf = new Uint8Array(await blob.arrayBuffer());
    let s = "";
    for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
    return { inline_data: { mime_type: blob.type, data: btoa(s) } };
  } catch (e) { return null; }
}

async function geminiSettings() {
  const { settings = {} } = await chrome.storage.local.get("settings");
  return settings;
}
const geminiURL = (m, method = "generateContent") =>
  `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(m)}:${method}`;

const busyStatus = (st) => st === 503 || st === 500 || st === 502 || st === 504;
// other text models of the user's key to use while one is overloaded (flash first, never tts/image/live/embedding)
let altCache = null;
async function altModels(key, current) {
  if (!altCache) {
    try {
      const r = await fetch("https://generativelanguage.googleapis.com/v1beta/models?pageSize=200", { headers: { "x-goog-api-key": key } });
      const j = await r.json();
      altCache = (j.models || []).filter(m => (m.supportedGenerationMethods || []).includes("generateContent"))
        .map(m => m.name.replace(/^models\//, ""))
        .filter(n => /^gemini-/.test(n) && /flash/.test(n) && !/tts|image|live|audio|embed|vision|exp|computer|robotics/.test(n));
    } catch (e) { altCache = []; }
  }
  const ver = (n) => parseFloat((n.match(/gemini-(\d+(?:\.\d+)?)/) || [])[1]) || 0;
  return altCache.filter(n => n !== current && !/latest$/.test(n))
    .sort((a, b) => ver(b) - ver(a) || /preview/.test(a) - /preview/.test(b)).slice(0, 3);
}
// One Gemini text call with the user's key/model. Follows Google's "use models/xxx" hint when a model is retired.
async function geminiGenerate(parts, generationConfig, tools) {
  const settings = await geminiSettings();
  const key = (settings.geminiKey || "").trim();
  if (!key) return { error: "ยังไม่ได้ใส่ Gemini API key (แท็บ ⚙️ ตั้งค่า)" };
  let model = (settings.geminiModel || DEFAULT_MODEL).trim();
  if (RETIRED_MODELS.includes(model)) model = DEFAULT_MODEL;
  const call = async (m) => {
    const r = await fetch(geminiURL(m), {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify({ contents: [{ role: "user", parts }], generationConfig, ...(tools ? { tools } : {}) })
    });
    return { r, j: await r.json().catch(() => ({})) };
  };
  let r, j;
  try {
    ({ r, j } = await call(model));
    const suggested = r.status === 404 && /models\/([\w.-]+)/.exec((j?.error?.message || "").split(/use /i)[1] || "");
    if (suggested && suggested[1] !== model) {
      model = suggested[1];
      ({ r, j } = await call(model));
      if (r.ok) await chrome.storage.local.set({ settings: { ...settings, geminiModel: model } });
    }
    // busy (503 "high demand") / 500: wait and retry, then try other flash models for this call only
    if (busyStatus(r.status)) {
      await new Promise(ok => setTimeout(ok, 2500));
      ({ r, j } = await call(model));
      for (const alt of busyStatus(r.status) ? await altModels(key, model) : []) {
        ({ r, j } = await call(alt));
        if (!busyStatus(r.status) && r.status !== 404) break;
      }
    }
  } catch (e) {
    return { error: "เชื่อมต่อ Gemini ไม่ได้: " + (e.message || e) };
  }
  if (busyStatus(r.status)) return { error: "Gemini มีคนใช้เยอะชั่วคราว (ลองรุ่นอื่นให้แล้วก็ยังเต็ม) รอ 1-2 นาทีแล้วกดใหม่" };
  if (r.status === 429) return { error: "โควตา Gemini ฟรีเต็มชั่วคราว รอสัก 1 นาทีแล้วกดใหม่" };
  if (!r.ok) return { error: `Gemini ตอบ ${r.status}: ${j?.error?.message || ""}` };
  return { json: j };
}
// 📈 trending product search words in Thailand this week. Google Search grounding first (no JSON mode with tools),
// then the model's own guess when grounding is refused. → {items:[{kw, cat, why, hot}], web} | {error}
const TREND_CATS = ["อิเล็กทรอนิกส์", "บ้านและครัว", "ความงาม", "แฟชั่น", "แม่และเด็ก", "สุขภาพ/กีฬา", "สัตว์เลี้ยง", "ยานยนต์/เครื่องมือ", "อื่นๆ"];
async function trendKeywords() {
  const d = new Date();
  const today = d.toLocaleDateString("th-TH", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  const ask = (web) => `วันนี้คือ ${today} (${d.toISOString().slice(0, 10)})
${web ? "ใช้ Google Search ค้น" : "คาดการณ์"}ว่าสัปดาห์นี้ในประเทศไทย สินค้าอะไรกำลังมาแรง / คนค้นหาและซื้อมากบน Shopee, TikTok Shop, Lazada
(ดูกระแสโซเชียล ข่าว เทศกาล วันหยุด ฤดูกาล อากาศ แคมเปญลดราคา เช่น 12.12 ปีใหม่ ฯลฯ ที่ตรงกับสัปดาห์นี้)
ตอบเป็น JSON array อย่างเดียว ไม่มีข้อความอื่น 24-30 รายการ กระจายหลายหมวด เรียงจากมาแรงที่สุด:
[{"kw":"คำค้นภาษาไทยสั้นๆ 1-4 คำ ที่พิมพ์ค้นใน Shopee แล้วเจอสินค้าได้เลย (ชื่อชนิดสินค้า ไม่ใช่ชื่อข่าว ใส่ชื่อแบรนด์/รุ่นได้ถ้าเป็นกระแสจริง)","cat":"หนึ่งใน ${TREND_CATS.join(" | ")}","why":"เหตุผลสั้นๆ ไม่เกิน 50 ตัวอักษร","hot":3}]
hot: 3 = มาแรงมาก, 2 = กำลังขึ้น, 1 = ขายดีตามฤดูกาล`;
  const parse = (g) => {
    const raw = g?.json?.candidates?.[0]?.content?.parts?.map(p => p.text || "").join("") || "";
    const m = raw.match(/\[[\s\S]*\]/);
    let arr; try { arr = JSON.parse(m ? m[0] : raw); } catch (e) { return null; }
    if (!Array.isArray(arr)) return null;
    const seen = new Set();
    return arr.map(t => ({ kw: String(t.kw || "").trim().slice(0, 40), cat: TREND_CATS.includes(t.cat) ? t.cat : "อื่นๆ", why: String(t.why || "").slice(0, 80), hot: Math.min(3, Math.max(1, +t.hot || 1)) }))
      .filter(t => t.kw && !seen.has(t.kw.toLowerCase()) && seen.add(t.kw.toLowerCase()));
  };
  let g = await geminiGenerate([{ text: ask(true) }], { temperature: 0.4 }, [{ google_search: {} }]);
  let items = !g.error && parse(g);
  if (items && items.length) return { items, web: true };
  g = await geminiGenerate([{ text: ask(false) }], { temperature: 0.5, responseMimeType: "application/json" });
  if (g.error) return { error: g.error };
  items = parse(g);
  return items && items.length ? { items, web: false } : { error: "AI ตอบรูปแบบไม่ถูก ลองกด 🔄 ใหม่" };
}
const geminiJSONText = (j) => {
  const raw = j?.candidates?.[0]?.content?.parts?.map(p => p.text || "").join("") || "";
  try { return JSON.parse(raw.replace(/^```(?:json)?|```$/g, "").trim()); } catch (e) { return null; }
};

// ---------- 🎬 Sales clip: script ----------
// Returns {hook, scenes:[{text, say}], cta, caption}
// What can honestly be said about the price. The grabbed price is the CHEAPEST option (often "tool only"),
// so with several options (or when the options are unknown) it is a "from" price.
// Is the page we opened the same product as the stored one? Model codes (B1791, 980F, H633-01) must agree when
// both titles have them; otherwise enough shared words. Used before trusting a background page read.
function titleWords(t) {
  return String(t || "").toLowerCase().replace(/[\[\](){}|,.:;!?"'“”‘’+*/\\#]/g, " ").split(/\s+/).filter(w => w.length >= 2);
}
function sameProduct(a, b) {
  const A = titleWords(a), B = titleWords(b);
  if (!A.length || !B.length) return true;                    // nothing to compare: do not block
  const code = (w) => /\d/.test(w) && /[a-z]/.test(w) && w.length >= 3;  // b1791, 980f, h633-01 (not plain "980")
  const ca = new Set(A.filter(code)), cb = new Set(B.filter(code));
  if (ca.size && cb.size && ![...ca].some(c => cb.has(c))) return false;
  const sb = new Set(B), shared = A.filter(w => sb.has(w)).length;
  return shared / Math.min(A.length, B.length) >= 0.4;
}
const BARE_RE = /เครื่องเปล่า|เฉพาะเครื่อง|เฉพาะตัวเครื่อง|ตัวเปล่า|ไม่รวมแบต|ไม่รวมแท่น|ไม่รวมที่ชาร์จ|body only|bare tool|tool only/i;
const fmtBaht = (n) => Number(n).toLocaleString("en-US", { maximumFractionDigits: 2 });
function priceFacts(p) {
  const lo = +String(p.price || "").replace(/,/g, "") || 0, hi = +String(p.priceMax || "").replace(/,/g, "") || 0;
  const variants = Array.isArray(p.variants) ? p.variants : null;        // null = page not read yet
  const from = !variants || variants.length > 1 || hi > lo;
  const bareOpt = (variants || []).find(v => BARE_RE.test(v)) || (BARE_RE.test(p.title || "") ? "เครื่องเปล่า" : "");
  return { lo, hi: hi > lo ? hi : 0, variants, from, bareOpt,
    label: lo ? (from ? "เริ่มต้น ฿" : "฿") + fmtBaht(lo) : "",
    short: lo ? "฿" + fmtBaht(lo) : "" };
}
// promo the clip should push (opts.promo = {on, text}); product.promo comes from the page (free shipping, shop codes)
function promoFacts(p, promo = {}) {
  if (!promo || !promo.on) return null;
  const pg = p.promo || {};
  const userText = (promo.text || "").trim();
  return { freeShip: !!pg.freeShip || /ส่งฟรี/.test(userText), codes: pg.codes || [], text: userText };
}

// 🙏 Thai polite endings follow the voice: a woman says ค่ะ / คะ (questions) / นะคะ, a man says ครับ.
// politeFix(text, "woman"|"man") fixes scripts the AI, the template or an older version wrote for the other gender.
const Q_WORDS = "ไหม|มั้ย|หรือเปล่า|รึเปล่า|เหรอ|หรอ|ยังไง|อย่างไร|อะไร|เท่าไร|เท่าไหร่|ใคร|ที่ไหน|ไหน|กี่|หรือยัง|ใช่ไหม|ใช่มั้ย";
const END_B = "(?=[\\s!?.,…\"'”)\\]]|$)";
function politeFix(text, gender) {
  let t = String(text || "");
  if (gender === "woman") {
    t = t.replace(/ครับผม/g, "ค่ะ")
      .replace(new RegExp(`(${Q_WORDS})(\\s*)(นะ)?ครับ`, "g"), "$1$2$3คะ")
      .replace(/นะครับ/g, "นะคะ").replace(/ครับ/g, "ค่ะ")
      .replace(/ผม(?=ใช้|ว่า|เอง|ชอบ|แนะนำ|บอก|ขอ|ก็|จะ|ได้|เลย|คิด|เจอ|ลอง|มี|อยาก)/g, "เรา");
  } else if (gender === "man") {
    t = t.replace(new RegExp(`(${Q_WORDS})(\\s*)(นะ)?ค[ะ่]ะ?` + END_B, "g"), "$1$2$3ครับ")
      .replace(new RegExp("นะค[่]?ะ" + END_B, "g"), "นะครับ").replace(new RegExp("ค่ะ" + END_B, "g"), "ครับ")
      .replace(new RegExp("คะ" + END_B, "g"), "ครับ").replace(/ดิฉัน/g, "ผม");
  }
  return t;
}
function scriptGender(script, gender) {
  if (!gender || !script) return script;
  return { ...script, hook: politeFix(script.hook, gender), cta: politeFix(script.cta, gender), caption: politeFix(script.caption, gender),
    scenes: (script.scenes || []).map(sc => ({ ...sc, text: politeFix(sc.text, gender), say: politeFix(sc.say, gender) })) };
}

async function writeClipScript(product, opts = {}) {
  const secs = opts.seconds || 25;
  const pf = priceFacts(product);
  const pr = promoFacts(product, opts.promo);
  const priceLine = !pf.lo ? "ไม่ระบุ"
    : pf.from ? `เริ่มต้น ${fmtBaht(pf.lo)} บาท${pf.hi ? ` (แพงสุด ${fmtBaht(pf.hi)} บาท)` : ""} — เป็นราคาของตัวเลือกที่ถูกที่สุด ไม่ใช่ราคาครบชุด`
    : `${fmtBaht(pf.lo)} บาท`;
  const promoBlock = !pr ? "" : `
โปรโมชันที่ต้องเน้น: ${[pr.freeShip ? "ส่งฟรี" : "", pr.codes.length ? "โค้ด/ส่วนลดของร้าน: " + pr.codes.join(", ") : "", pr.text].filter(Boolean).join(" • ") || "มีโค้ดส่วนลดให้เก็บก่อนสั่ง"}
- ให้มี 1 ฉากก่อนฉากสุดท้าย บอกว่า "กดเก็บโค้ดส่วนลดก่อนสั่ง ยิ่งใช้โค้ดยิ่งถูกลงไปอีก"${pr.freeShip ? " แถมส่งฟรี" : ""}
- ตัวเลขส่วนลดให้ใช้เฉพาะที่อยู่ในบรรทัดโปรโมชันนี้เท่านั้น ถ้าไม่มีตัวเลขให้พูดกว้างๆ ว่า "ถูกลงไปอีก" ห้ามแต่งตัวเลขเอง
- แคปชันใส่ประโยคชวนเก็บโค้ดด้วย`;
  const prompt = `คุณคือครีเอเตอร์ทำคลิปสั้นขายของ (TikTok / Reels / Shopee Video) มือโปรในไทย
เขียนสคริปต์คลิปแนวตั้งยาวประมาณ ${secs} วินาที สำหรับสินค้านี้ เป็นภาษาไทย

ข้อมูลสินค้า:
ชื่อ: ${product.title}
ราคา: ${priceLine}
${pf.variants?.length ? "ตัวเลือกสินค้า (ราคาไม่เท่ากัน): " + pf.variants.join(" | ") : pf.variants ? "" : "ตัวเลือกสินค้า: ไม่ทราบ (อาจมีหลายแบบ ราคาต่างกัน)"}
${pf.bareOpt ? `ราคาเริ่มต้นคือแบบ "${pf.bareOpt}" = ตัวเครื่องอย่างเดียว ไม่รวมแบตเตอรี่และแท่นชาร์จ` : ""}
รายละเอียด: ${(product.desc || "").slice(0, 1200)}
${opts.extra ? "หมายเหตุจากผู้ใช้: " + opts.extra : ""}
โทน: ${TONES[opts.tone] || TONES.fun}

โครงคลิป:
- hook: ประโยคเปิด 3 วินาทีแรกที่ทำให้คนหยุดเลื่อน (ไม่เกิน 40 ตัวอักษร)
- scenes: ${opts.scenes || 5} ฉาก แต่ละฉากมี text = ข้อความขึ้นจอสั้นๆ ไม่เกิน 28 ตัวอักษร (ใส่อีโมจิได้ 1 ตัว) และ say = บทพากย์ 1-2 ประโยคพูดเป็นธรรมชาติ
  ฉากแรกพูด hook ฉากสุดท้ายชวนกดตะกร้า
- cta: ข้อความปุ่มท้ายคลิป ไม่เกิน 20 ตัวอักษร เช่น "กดตะกร้าเลย 🛒"
- caption: แคปชันสั้นสำหรับโพสต์คลิป 1-2 บรรทัด + แฮชแท็ก 3-5 อัน
บทพากย์รวมทุกฉากอ่านจบใน ${secs} วินาที (ประมาณ ${Math.round(secs * 7)} ตัวอักษร)
ห้ามแต่งสรรพคุณที่ไม่มีในข้อมูล ห้ามอ้างทางการแพทย์ ห้ามพูดลิงก์
กฎเรื่องราคาและของที่ได้ (สำคัญมาก ลูกค้าจะเข้าใจผิดถ้าพูดผิด):
- ${pf.from ? `พูดราคาว่า "เริ่มต้น ${fmtBaht(pf.lo)} บาท" เสมอ ห้ามพูดราคาเดียวลอยๆ` : "พูดราคาตามข้อมูลเท่านั้น"} ห้ามแต่งราคาอื่น
- ห้ามบอกว่าในราคานี้ได้/แถม/รวม แบตเตอรี่ ที่ชาร์จ หรืออุปกรณ์เสริม เว้นแต่ชื่อสินค้าหรือชื่อตัวเลือกบอกชัดว่าราคานั้นรวมอยู่ — รูปสินค้ามักโชว์ของในชุดที่แพงกว่า อย่าเชื่อรูป
- ${pf.bareOpt ? 'ถ้าพูดราคาเริ่มต้น ให้บอกว่า "เฉพาะตัวเครื่อง" และบอกว่ามีแบบครบชุดให้เลือก' : "ถ้ามีหลายตัวเลือก บอกได้ว่ามีหลายแบบให้เลือก"}
${promoBlock}
${opts.gender === "woman" ? "ผู้พากย์เป็นผู้หญิง: ลงท้ายสุภาพด้วย ค่ะ (ประโยคบอกเล่า) / คะ (คำถาม) / นะคะ ห้ามใช้ ครับ หรือ ผม — ใช้สรรพนาม เรา" : opts.gender === "man" ? "ผู้พากย์เป็นผู้ชาย: ลงท้ายสุภาพด้วย ครับ / นะครับ ห้ามใช้ ค่ะ คะ — ใช้สรรพนาม ผม หรือ เรา" : ""}
${opts.presenter ? `ในคลิปมีช็อตคนนำเสนอสินค้าที่สร้างด้วย AI (ไม่ใช่ลูกค้าจริง):
- ห้ามพูดว่าเป็นลูกค้า ห้ามพูดว่า "ใช้เองมา" "ซื้อมาใช้แล้ว" หรือเล่าประสบการณ์ใช้จริง ให้พูดแบบผู้นำเสนอแนะนำสินค้า
- ฉากแรกพูดคู่กับภาพคนถือสินค้า ให้เป็นประโยคชวนดู` : ""}
ตอบเป็น JSON เท่านั้น: {"hook":"...","scenes":[{"text":"...","say":"..."}],"cta":"...","caption":"..."}`;
  const parts = [{ text: prompt }];
  if (opts.useImage !== false && product.images?.[0]) {
    const img = await imageToInline(product.images[0]);
    if (img) parts.push(img);
  }
  const g = await geminiGenerate(parts, { temperature: 0.9, responseMimeType: "application/json" });
  if (g.error) return g;
  const o = geminiJSONText(g.json);
  if (!o || !Array.isArray(o.scenes) || !o.scenes.length) return { error: "อ่านสคริปต์จาก AI ไม่ได้ ลองกดใหม่อีกครั้ง" };
  return {
    script: scriptGender({
      hook: String(o.hook || "").trim(),
      scenes: o.scenes.map(s => ({ text: String(s.text || "").trim(), say: String(s.say || "").trim() })).filter(s => s.text || s.say),
      cta: String(o.cta || "กดตะกร้าเลย 🛒").trim(),
      caption: String(o.caption || "").trim()
    }, opts.gender)
  };
}

// ---------- 🧑 prompts for Google Flow (Veo): a presenter with the product ----------
// The owner pastes them into labs.google/flow with the cover photo as the reference image (free daily credits).
const FLOW_WHO = {
  woman: "a friendly Thai woman in her late 20s with a natural look, casual neat outfit",
  man: "a friendly Thai man in his late 20s, casual neat outfit",
  hands: "only a person's hands (no face visible)"
};
const FLOW_RULES = "The product must look exactly like the reference image: same shape, size, colours, buttons and printed labels. Do not add, change or invent any logo, brand name or text. Vertical 9:16 smartphone video, about 8 seconds, natural daylight, realistic, handheld UGC style with gentle camera movement. No on-screen text, no subtitles, no captions, no watermark. No dialogue, no voice-over, no music, no singing; quiet natural room sound only.";
// AI look at ALL product photos + title + details → exactly what the product is (a promo photo often also shows the
// tool it fits, a battery, the box, text) and where it is in each photo, so the clip page can crop clean references.
// imgs = [{b64}] JPEG thumbnails in the order of the clip page's photos.
async function productBrief(product, imgs) {
  const prompt = `You prepare reference material for an AI video model that must show this product EXACTLY as it really is.
Product title (Thai): ${product.title}
Details from the shop page: ${(product.desc || "").slice(0, 1500)}
Options: ${(product.variants || []).join(" | ") || "-"}
The photos below are numbered from 0. Shop photos often ALSO show other things for illustration (the tool/device the product fits on, batteries, packaging, people, banners, prices, text). Work out which object is the product actually sold.
Answer JSON only:
{"what": "one precise English sentence: what the product is, its shape, material, colours, transparency, visible parts and real size (use the details; give dimensions if known)",
 "use": "one English sentence: how a person really uses it (what it attaches to, where it is held)",
 "not": "short English list of things in the photos that are NOT part of the product and must not be merged into it",
 "th": "สรุปภาษาไทย 1-2 ประโยค: สินค้าคืออะไร ขนาดเท่าไร และของในรูปที่ไม่ใช่สินค้า",
 "worn": true if the product is clothing, a costume, shoes, a hat or anything worn on the body, else false,
 "kids": true if the product is made for children or babies (or children model it in the photos), else false,
 "best": [up to 3 photo numbers where the product is clearest with the least text, best first; prefer photos where it is shown alone (flat lay, hanger, mannequin) over photos of people],
 "boxes": {"photo number": [ymin, xmin, ymax, xmax] bounding box of ONLY the product in that photo, 0-1000 scale},
 "faces": {"photo number": [[ymin, xmin, ymax, xmax], ...] every human face in that photo (include hair), 0-1000 scale; omit photos without faces}}
The video model refuses reference photos showing real people, so the faces will be blanked out of the crops.`;
  const parts = [{ text: prompt }];
  imgs.forEach((im, i) => parts.push({ text: `photo ${i}:` }, { inline_data: { mime_type: "image/jpeg", data: im.b64 } }));
  const g = await geminiGenerate(parts, { temperature: 0.2, responseMimeType: "application/json" });
  if (g.error) return g;
  const o = geminiJSONText(g.json);
  if (!o?.what) return { error: "AI อ่านรูปสินค้าไม่ได้" };
  const best = [...new Set((o.best || []).map(Number))].filter(i => i >= 0 && i < imgs.length).slice(0, 3);
  const boxes = {};
  for (const [k, b] of Object.entries(o.boxes || {})) if (Array.isArray(b) && b.length === 4 && b.every(n => Number.isFinite(+n))) boxes[+k] = b.map(Number);
  const faces = {};
  for (const [k, list] of Object.entries(o.faces || {})) {
    const ok = (Array.isArray(list?.[0]) ? list : [list]).filter(b => Array.isArray(b) && b.length === 4 && b.every(n => Number.isFinite(+n))).map(b => b.map(Number));
    if (ok.length) faces[+k] = ok;
  }
  return { th: String(o.th || "").trim(), what: String(o.what).trim(), use: String(o.use || "").trim(), not: String(o.not || "").trim(),
    worn: !!o.worn, kids: !!o.kids, best, boxes, faces };
}
// children's products: never show a child (Flow blocks real/child faces from the shop photos) → adult hands, hanger, flat lay
const KIDS_RULE = "Do not show any child or baby. Show the item on its own: on a hanger, laid flat or held up by an adult's hands only (no face visible).";
const briefLines = (b) => !b ? "" : `The product is ONLY this: ${b.what}${b.use ? " It is used like this: " + b.use : ""}${b.not ? " Do NOT show or merge into it: " + b.not + "." : ""} Keep its true size relative to the hands.${b.kids ? " " + KIDS_RULE : ""}`;
function templateFlowPrompts(product, who = "woman", brief) {
  if (brief?.kids) who = "hands";
  const what = brief ? "the product (" + brief.what.replace(/\.$/, "") + ")" : "the product shown in the reference image";
  const w = FLOW_WHO[who] || FLOW_WHO.woman;
  return [
    { name: "ถือโชว์หน้ากล้อง", prompt: `${who === "hands" ? "Close-up: " + w : w + ","} in a bright, tidy modern Thai home, holds ${what} toward the camera with both hands, ${who === "hands" ? "turns it slowly to show the front and the sides" : "smiles, nods and slowly turns it to show the front and the sides"}. ${briefLines(brief)} ${FLOW_RULES}` },
    { name: "วางบนโต๊ะ (มือ)", prompt: `Close-up on a clean wooden table: ${FLOW_WHO.hands} place ${what} down, then point at its main parts one by one. Slow push-in camera. ${briefLines(brief)} ${FLOW_RULES}` }
  ];
}
async function writeFlowPrompts(product, opts = {}) {
  const b = opts.brief, who = b?.kids ? "hands" : (opts.who || "woman");
  const prompt = `You write prompts for Google Flow (Veo text/image-to-video). The user will attach clean photos of the product (given here) as reference images.
Product title (Thai): ${product.title}
Details: ${(product.desc || "").slice(0, 800)}
${b ? `WHAT THE PRODUCT REALLY IS: ${b.what}
HOW IT IS USED: ${b.use}
NOT PART OF THE PRODUCT (never merge into it): ${b.not}
Every prompt must describe the product with these facts (shape, material, colours, real size) and include this sentence: "${briefLines(b)}"` : ""}
Presenter: ${FLOW_WHO[who] || FLOW_WHO.woman}
Write 3 short English prompts (each 50-90 words), each one ~8 second shot for a vertical selling clip:
1) the presenter holds the product toward the camera and shows it, setting that fits who uses this product in Thailand
2) the presenter uses / demonstrates the product the normal way it is used (only what the title and photo clearly show; no exaggerated results, no before/after claims)${b?.kids ? "\nThis is a children's product: " + KIDS_RULE + " Shot 2 shows its details (fabric, stitching, parts) instead of a child using it." : ""}
3) a close-up of hands showing the product's details
Describe the product by what it really is (shape, material, colour, size), not by brand. Shot 2 must show the REAL way it is used${b?.use ? " (" + b.use + ")" : ""}.
End EVERY prompt with exactly this sentence block: "${FLOW_RULES}"
Also give a short Thai name for each shot.
Answer JSON only: {"prompts":[{"name":"...","prompt":"..."}]}`;
  const parts = [{ text: prompt }];
  if (opts.images?.length) opts.images.forEach(b64 => parts.push({ inline_data: { mime_type: "image/jpeg", data: b64 } }));
  else if (product.images?.[0]) { const img = await imageToInline(product.images[0]); if (img) parts.push(img); }
  const g = await geminiGenerate(parts, { temperature: 0.8, responseMimeType: "application/json" });
  if (g.error) return g;
  const o = geminiJSONText(g.json);
  const list = (o?.prompts || []).map(x => ({ name: String(x.name || "").trim() || "ช็อต", prompt: String(x.prompt || "").trim() })).filter(x => x.prompt.length > 40);
  if (!list.length) return { error: "อ่านคำสั่งจาก AI ไม่ได้" };
  for (const x of list) {
    if (b && !x.prompt.includes("The product is ONLY")) x.prompt += " " + briefLines(b);
    if (!x.prompt.includes("No on-screen text")) x.prompt += " " + FLOW_RULES;
  }
  return { prompts: list };
}

// No-AI script from the product data
function templateClipScript(product, opts = {}) {
  const pf = priceFacts(product);
  const pr = promoFacts(product, opts.promo);
  const name = (product.title || "").replace(/[\[【(（][^\]】)）]*[\]】)）]/g, " ").replace(/\s+/g, " ").trim();
  const short = [...name].slice(0, 26).join("");
  const scenes = [
    { text: "ของมันต้องมี! ✨", say: "ใครกำลังหา " + short + " อยู่ ดูตัวนี้เลย" },
    { text: short, say: name.slice(0, 80) }
  ];
  if (product.sold) scenes.push({ text: "ขายไปแล้ว " + product.sold.toLocaleString() + " ชิ้น 🔥", say: "ขายไปแล้วกว่า " + product.sold.toLocaleString() + " ชิ้น" });
  if (pf.lo) scenes.push(pf.from
    ? { text: pf.label + (pf.bareOpt ? " (ตัวเครื่อง)" : ""),
        say: "ราคาเริ่มต้นเพียง " + fmtBaht(pf.lo) + " บาท" + (pf.bareOpt ? " สำหรับตัวเครื่อง มีแบบครบชุดให้เลือกด้วย" : " มีหลายแบบให้เลือก") }
    : { text: "ราคาเพียง " + pf.label, say: "ราคาเพียง " + fmtBaht(pf.lo) + " บาทเท่านั้น" });
  if (pr) scenes.push({ text: "ใช้โค้ด ยิ่งถูก! 🎟️" + (pr.freeShip ? " ส่งฟรี" : ""),
    say: "กดเก็บโค้ดส่วนลดก่อนสั่ง ยิ่งใช้โค้ดยิ่งถูกลงไปอีก" + (pr.freeShip ? " แถมส่งฟรีด้วย" : "") });
  scenes.push({ text: "กดตะกร้าเลย 🛒", say: "สนใจกดตะกร้าได้เลย ของมีจำนวนจำกัดนะ" });
  const capPrice = pf.lo ? (pf.from ? "💰 เริ่มต้น " : "💰 ") + pf.short + (pf.bareOpt ? " (ตัวเครื่อง)" : "") + "\n" : "";
  const capPromo = pr ? "🎟️ เก็บโค้ดก่อนสั่ง ยิ่งใช้ยิ่งถูก" + (pr.freeShip ? " + ส่งฟรี" : "") + "\n" : "";
  return { hook: "ของมันต้องมี!", scenes, cta: "กดตะกร้าเลย 🛒", caption: "✨ " + short + "\n" + capPrice + capPromo + "🛒 กดตะกร้าได้เลย #ของดีบอกต่อ #รีวิวสินค้า #Shopee" };
}

// ---------- 🎬 Sales clip: voice-over (Gemini TTS) ----------
const DEFAULT_TTS_MODEL = "gemini-2.5-flash-preview-tts";
const voiceGender = (v) => /^หญิง/.test(TTS_VOICES[v] || "") ? "woman" : /^ชาย/.test(TTS_VOICES[v] || "") ? "man" : "";
const TTS_VOICES = { Kore: "หญิง สดใส", Aoede: "หญิง นุ่ม", Leda: "หญิง วัยรุ่น", Puck: "ชาย ร่าเริง", Charon: "ชาย ทุ้ม", Fenrir: "ชาย ตื่นเต้น" };
// Find a TTS model this key can use (names change as Google renames previews)
async function findTTSModel(key) {
  try {
    const r = await fetch("https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000", { headers: { "x-goog-api-key": key } });
    const j = await r.json();
    const names = (j.models || []).filter(m => /tts/i.test(m.name) && (m.supportedGenerationMethods || []).includes("generateContent"))
      .map(m => m.name.replace(/^models\//, ""));
    return names.find(n => /flash/.test(n) && !/preview/.test(n)) || names.find(n => /flash/.test(n)) || names[0] || null;
  } catch (e) { return null; }
}
// text → {pcm: Int16Array, rate} or {error}
async function geminiTTS(text, voice = "Kore", style = "") {
  const settings = await geminiSettings();
  const key = (settings.geminiKey || "").trim();
  if (!key) return { error: "ยังไม่ได้ใส่ Gemini API key (แท็บ ⚙️ ตั้งค่า)" };
  let model = (settings.ttsModel || DEFAULT_TTS_MODEL).trim();
  const body = JSON.stringify({
    contents: [{ parts: [{ text: (style ? style + ": " : "") + text }] }],
    generationConfig: { responseModalities: ["AUDIO"], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voice } } } }
  });
  const call = (m) => fetch(geminiURL(m), { method: "POST", headers: { "Content-Type": "application/json", "x-goog-api-key": key }, body })
    .then(async r => ({ r, j: await r.json().catch(() => ({})) }));
  let r, j;
  try {
    ({ r, j } = await call(model));
    if (r.status === 404 || r.status === 400 && /not (found|supported)/i.test(j?.error?.message || "")) {
      const m2 = await findTTSModel(key);
      if (m2 && m2 !== model) {
        model = m2;
        ({ r, j } = await call(model));
        if (r.ok) await chrome.storage.local.set({ settings: { ...settings, ttsModel: model } });
      }
    }
  } catch (e) { return { error: "เชื่อมต่อ Gemini (เสียงพากย์) ไม่ได้: " + (e.message || e) }; }
  if (r.status === 429) return { error: "โควตาเสียงพากย์ Gemini เต็มชั่วคราว (ฟรีใช้ได้จำกัดต่อวัน) รอสักพัก หรือทำคลิปแบบไม่มีเสียงพากย์" };
  if (!r.ok) return { error: `Gemini (เสียงพากย์) ตอบ ${r.status}: ${j?.error?.message || ""}` };
  const part = (j?.candidates?.[0]?.content?.parts || []).find(p => p.inlineData || p.inline_data);
  const d = part && (part.inlineData || part.inline_data);
  if (!d?.data) return { error: "Gemini ไม่ได้ส่งเสียงกลับมา ลองใหม่อีกครั้ง" };
  const rate = +(/rate=(\d+)/.exec(d.mimeType || d.mime_type || "") || [])[1] || 24000;
  const bin = atob(d.data);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return { pcm: new Int16Array(bytes.buffer, 0, bytes.length >> 1), rate, model };
}

// ---------- 🎤 Backup voices: Microsoft Azure Speech (free F0: 500,000 chars/month) and the Mac's own Thai voice ----------
// Gemini voice → closest Azure Thai neural voice
const AZURE_VOICE = { Kore: "th-TH-PremwadeeNeural", Aoede: "th-TH-AcharaNeural", Leda: "th-TH-AcharaNeural",
  Puck: "th-TH-NiwatNeural", Charon: "th-TH-NiwatNeural", Fenrir: "th-TH-NiwatNeural" };
const xmlEsc = (s) => String(s).replace(/[<>&'"]/g, c => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", "'": "&apos;", '"': "&quot;" }[c]));
function voiceTempo(voice, style) {
  const fast = /ตื่นเต้น|เร็ว/.test(style || ""), calm = /สบาย|เป็นกันเอง/.test(style || "");
  return { fast, calm, deep: voice === "Charon" };
}
async function azureTTS(text, voice = "Kore", style = "") {
  const { settings = {} } = await chrome.storage.local.get("settings");
  const key = (settings.azureKey || "").trim(), region = (settings.azureRegion || "southeastasia").trim().toLowerCase();
  if (!key) return { error: "ยังไม่ได้ใส่ Azure Speech key (แท็บ ⚙️ ตั้งค่า → 🎤 เสียงพากย์สำรอง)", skip: true };
  const name = AZURE_VOICE[voice] || "th-TH-PremwadeeNeural";
  const t = voiceTempo(voice, style);
  const ssml = `<speak version="1.0" xml:lang="th-TH"><voice name="${name}"><prosody rate="${t.fast ? "+12%" : t.calm ? "+0%" : "+6%"}" pitch="${t.fast ? "+5%" : t.deep ? "-6%" : "+0%"}">${xmlEsc(text)}</prosody></voice></speak>`;
  let r;
  try {
    r = await fetch(`https://${region}.tts.speech.microsoft.com/cognitiveservices/v1`, {
      method: "POST", body: ssml,
      headers: { "Ocp-Apim-Subscription-Key": key, "Content-Type": "application/ssml+xml", "X-Microsoft-OutputFormat": "raw-24khz-16bit-mono-pcm" }
    });
  } catch (e) { return { error: `ต่อ Azure ไม่ได้ (เช็ก region "${region}"): ` + (e.message || e) }; }
  if (r.status === 401 || r.status === 403) return { error: "Azure: key หรือ region ไม่ถูกต้อง (ดูใน Azure → Keys and Endpoint)" };
  if (r.status === 429) return { error: "Azure: โควตาฟรีเดือนนี้เต็ม หรือเรียกถี่เกินไป" };
  if (!r.ok) return { error: `Azure ตอบ ${r.status}: ` + (await r.text().catch(() => "")).slice(0, 120) };
  const buf = await r.arrayBuffer();
  if (buf.byteLength < 1000) return { error: "Azure ไม่ได้ส่งเสียงกลับมา" };
  return { pcm: new Int16Array(buf, 0, buf.byteLength >> 1), rate: 24000, label: "Azure " + name.replace(/^th-TH-|Neural$/g, "") };
}
// The Mac's built-in Thai voice through the Native Messaging host (tools/host.sh "say") → AAC (m4a) bytes
async function macTTS(text, voice = "Kore", style = "") {
  const { settings = {} } = await chrome.storage.local.get("settings");
  const t = voiceTempo(voice, style);
  let r;
  try {
    r = await chrome.runtime.sendNativeMessage("com.kengamp.autopost", { cmd: "say", text, voice: settings.macVoice || "Kanya", rate: String(t.fast ? 205 : t.calm ? 180 : 190) });
  } catch (e) { return { error: "เสียง Mac ใช้ได้เฉพาะ Mac ที่ติดตั้งด้วย mac-install.sh" }; }
  if (!r?.ok) return { error: "เสียง Mac: " + (r?.error || "ไม่ทราบสาเหตุ") };
  if (!r.audio) return { error: "เสียง Mac: ตัวช่วยบน Mac ยังเป็นรุ่นเก่า กด 🔄 อัปเดตแล้วลองใหม่" };
  const bin = atob(r.audio);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return { encoded: bytes.buffer, label: "Mac " + (settings.macVoice || "Kanya") };
}
// Voice-over with fallback. prov: "auto" (Gemini → Azure → Mac) | "gemini" | "azure" | "mac"
// → {pcm, rate} or {encoded} plus {label, notes[]}, or {error}
const TTS_PROVIDERS = { gemini: "Gemini", azure: "Azure", mac: "เสียง Mac" };
async function speakText(text, voice = "Kore", style = "", prov = "auto") {
  const auto = prov === "auto" || !TTS_PROVIDERS[prov];
  const order = auto ? ["gemini", "azure", "mac"] : [prov];
  const notes = [];
  for (const p of order) {
    if (p === "gemini" && auto) {          // after a quota error, skip Gemini for a while instead of waiting on it each clip
      const { ttsGeminiOffUntil = 0 } = await chrome.storage.session.get("ttsGeminiOffUntil").catch(() => ({}));
      if (Date.now() < ttsGeminiOffUntil) { notes.push("Gemini โควตาเต็ม (พักไว้ชั่วคราว)"); continue; }
    }
    const r = p === "gemini" ? await geminiTTS(text, voice, style)
      : p === "azure" ? await azureTTS(text, voice, style) : await macTTS(text, voice, style);
    if (!r.error) return { ...r, label: r.label || "Gemini " + (TTS_VOICES[voice] || voice), provider: p, notes };
    if (p === "gemini" && auto && /โควตา|429/.test(r.error)) await chrome.storage.session.set({ ttsGeminiOffUntil: Date.now() + 60 * 60e3 }).catch(() => {});
    if (!(auto && r.skip)) notes.push(r.error);
  }
  return { error: notes.join(" • ") || "ทำเสียงพากย์ไม่ได้" };
}

// product: {title, price, desc, images, site}; opts: {platforms:[], tone, link, extra, useImage}
async function writeCaptions(product, opts) {
  const plats = opts.platforms.filter(p => PLATFORMS[p]);
  const spec = plats.map(p => {
    const P = PLATFORMS[p];
    return `- "${p}" (${P.name}): ${P.style}; แฮชแท็ก ${P.tags} อัน; ความยาวรวมไม่เกิน ${P.max} ตัวอักษร`;
  }).join("\n");

  const prompt = `คุณคือนักเขียนคอนเทนต์ขายของออนไลน์มือโปรสำหรับนายหน้า Affiliate ในไทย
เขียนแคปชันขายสินค้านี้เป็นภาษาไทย แยกตามแพลตฟอร์ม

ข้อมูลสินค้า (จาก ${product.site || "ร้านค้า"}):
ชื่อ: ${product.title}
ราคา: ${(() => { const f = priceFacts(product); return !f.lo ? "ไม่ระบุ" : f.from ? `เริ่มต้น ${fmtBaht(f.lo)} บาท (ราคาตัวเลือกที่ถูกที่สุด ไม่ใช่ราคาครบชุด)${f.bareOpt ? ` แบบ "${f.bareOpt}" ไม่รวมแบต/ที่ชาร์จ` : ""}` : fmtBaht(f.lo) + " บาท"; })()}
${Array.isArray(product.variants) && product.variants.length ? "ตัวเลือกสินค้า: " + product.variants.join(" | ") : ""}
รายละเอียด: ${(product.desc || "").slice(0, 1200)}
${opts.extra ? "หมายเหตุจากผู้ใช้: " + opts.extra : ""}

โทนภาษา: ${TONES[opts.tone] || TONES.fun}
แพลตฟอร์ม:
${spec}

กติกา:
- ห้ามแต่งสรรพคุณ ส่วนผสม หรือรางวัลที่ไม่มีในข้อมูล ห้ามอ้างทางการแพทย์
- ถ้าราคาเป็น "เริ่มต้น" ให้เขียนว่าเริ่มต้นเสมอ ห้ามบอกว่าราคานั้นได้/แถมแบต ที่ชาร์จ หรืออุปกรณ์ในรูป ถ้าข้อมูลไม่ได้บอกชัด
- ไม่ต้องใส่ลิงก์ในแคปชัน (ระบบจะต่อท้ายให้เอง) ใช้คำว่า "กดตะกร้า" หรือ "กดลิงก์" แทน
- แฮชแท็กให้แยกไว้ในช่อง hashtags ไม่ต้องใส่ใน caption และขึ้นต้นด้วย #
ตอบเป็น JSON เท่านั้น รูปแบบ: {"<platform>": {"caption": "...", "hashtags": ["#..."]}, ...}`;

  const parts = [{ text: prompt }];
  if (opts.useImage && product.images?.[0]) {
    const img = await imageToInline(product.images[0]);
    if (img) parts.push(img);
  }

  const g = await geminiGenerate(parts, { temperature: 0.9, responseMimeType: "application/json" });
  if (g.error) return g;
  const j = g.json;
  const out = geminiJSONText(j);
  if (!out) return { error: "อ่านผลจาก AI ไม่ได้ ลองกดใหม่อีกครั้ง" };

  const result = {};
  for (const p of plats) {
    const o = out[p] || {};
    const tags = (o.hashtags || []).map(t => "#" + String(t).replace(/^#+/, "").replace(/\s+/g, "")).filter(t => t.length > 1);
    result[p] = assemble(p, String(o.caption || "").trim(), tags, opts.link);
  }
  return { captions: result };
}

// Caption + link + hashtags, trimmed to the platform limit
function assemble(p, caption, tags, link) {
  const max = PLATFORMS[p]?.max || 2200;
  const linkPart = link && p !== "tiktok" && p !== "shopee" ? "\n🛒 " + link : "";
  let tagPart = tags.length ? "\n\n" + tags.join(" ") : "";
  let text = caption + linkPart + tagPart;
  while ([...text].length > max && tags.length) {
    tags = tags.slice(0, -1);
    tagPart = tags.length ? "\n\n" + tags.join(" ") : "";
    text = caption + linkPart + tagPart;
  }
  if ([...text].length > max) {
    const room = max - [...(linkPart + tagPart)].length - 1;
    text = [...caption].slice(0, Math.max(room, 0)).join("") + "…" + linkPart + tagPart;
  }
  return text;
}

// No-AI fallback: simple template
function templateCaption(product, p, link) {
  const name = (product.title || "").replace(/[\[【(（][^\]】)）]*[\]】)）]/g, " ").replace(/\s+/g, " ").trim().slice(0, 80);
  const price = product.price ? `💸 ราคาเพียง ${product.price} บาท\n` : "";
  const cap = `✨ ${name}\n${price}🛒 กดตะกร้า / กดลิงก์ได้เลย`;
  return assemble(p, cap, ["#ของดีบอกต่อ", "#รีวิวสินค้า", "#" + (product.site || "Shopee").replace(/\s/g, "")], link);
}
