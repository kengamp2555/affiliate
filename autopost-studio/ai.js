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

// product: {title, price, desc, images, site}; opts: {platforms:[], tone, link, extra, useImage}
async function writeCaptions(product, opts) {
  const { settings = {} } = await chrome.storage.local.get("settings");
  const key = (settings.geminiKey || "").trim();
  if (!key) return { error: "ยังไม่ได้ใส่ Gemini API key (แท็บ ⚙️ ตั้งค่า)" };
  let model = (settings.geminiModel || DEFAULT_MODEL).trim();
  if (RETIRED_MODELS.includes(model)) model = DEFAULT_MODEL;

  const plats = opts.platforms.filter(p => PLATFORMS[p]);
  const spec = plats.map(p => {
    const P = PLATFORMS[p];
    return `- "${p}" (${P.name}): ${P.style}; แฮชแท็ก ${P.tags} อัน; ความยาวรวมไม่เกิน ${P.max} ตัวอักษร`;
  }).join("\n");

  const prompt = `คุณคือนักเขียนคอนเทนต์ขายของออนไลน์มือโปรสำหรับนายหน้า Affiliate ในไทย
เขียนแคปชันขายสินค้านี้เป็นภาษาไทย แยกตามแพลตฟอร์ม

ข้อมูลสินค้า (จาก ${product.site || "ร้านค้า"}):
ชื่อ: ${product.title}
ราคา: ${product.price ? product.price + " บาท" : "ไม่ระบุ"}
รายละเอียด: ${(product.desc || "").slice(0, 1200)}
${opts.extra ? "หมายเหตุจากผู้ใช้: " + opts.extra : ""}

โทนภาษา: ${TONES[opts.tone] || TONES.fun}
แพลตฟอร์ม:
${spec}

กติกา:
- ห้ามแต่งสรรพคุณ ส่วนผสม หรือรางวัลที่ไม่มีในข้อมูล ห้ามอ้างทางการแพทย์
- ไม่ต้องใส่ลิงก์ในแคปชัน (ระบบจะต่อท้ายให้เอง) ใช้คำว่า "กดตะกร้า" หรือ "กดลิงก์" แทน
- แฮชแท็กให้แยกไว้ในช่อง hashtags ไม่ต้องใส่ใน caption และขึ้นต้นด้วย #
ตอบเป็น JSON เท่านั้น รูปแบบ: {"<platform>": {"caption": "...", "hashtags": ["#..."]}, ...}`;

  const parts = [{ text: prompt }];
  if (opts.useImage && product.images?.[0]) {
    const img = await imageToInline(product.images[0]);
    if (img) parts.push(img);
  }

  const call = async (m) => {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(m)}:generateContent`;
    const r = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify({
        contents: [{ role: "user", parts }],
        generationConfig: { temperature: 0.9, responseMimeType: "application/json" }
      })
    });
    return { r, j: await r.json().catch(() => ({})) };
  };
  let r, j;
  try {
    ({ r, j } = await call(model));
    // Model retired → Google's error names the replacement ("use models/xxx"): switch to it and remember
    const suggested = r.status === 404 && /models\/([\w.-]+)/.exec((j?.error?.message || "").split(/use /i)[1] || "");
    if (suggested && suggested[1] !== model) {
      model = suggested[1];
      ({ r, j } = await call(model));
      if (r.ok) await chrome.storage.local.set({ settings: { ...settings, geminiModel: model } });
    }
  } catch (e) {
    return { error: "เชื่อมต่อ Gemini ไม่ได้: " + (e.message || e) };
  }
  if (r.status === 429) return { error: "โควตา Gemini ฟรีเต็มชั่วคราว รอสัก 1 นาทีแล้วกดใหม่" };
  if (!r.ok) return { error: `Gemini ตอบ ${r.status}: ${j?.error?.message || ""}` };
  const raw = j?.candidates?.[0]?.content?.parts?.map(p => p.text || "").join("") || "";
  let out;
  try { out = JSON.parse(raw.replace(/^```(?:json)?|```$/g, "").trim()); }
  catch (e) { return { error: "อ่านผลจาก AI ไม่ได้ ลองกดใหม่อีกครั้ง" }; }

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
