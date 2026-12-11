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

// One Gemini text call with the user's key/model. Follows Google's "use models/xxx" hint when a model is retired.
async function geminiGenerate(parts, generationConfig) {
  const settings = await geminiSettings();
  const key = (settings.geminiKey || "").trim();
  if (!key) return { error: "ยังไม่ได้ใส่ Gemini API key (แท็บ ⚙️ ตั้งค่า)" };
  let model = (settings.geminiModel || DEFAULT_MODEL).trim();
  if (RETIRED_MODELS.includes(model)) model = DEFAULT_MODEL;
  const call = async (m) => {
    const r = await fetch(geminiURL(m), {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify({ contents: [{ role: "user", parts }], generationConfig })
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
  } catch (e) {
    return { error: "เชื่อมต่อ Gemini ไม่ได้: " + (e.message || e) };
  }
  if (r.status === 429) return { error: "โควตา Gemini ฟรีเต็มชั่วคราว รอสัก 1 นาทีแล้วกดใหม่" };
  if (!r.ok) return { error: `Gemini ตอบ ${r.status}: ${j?.error?.message || ""}` };
  return { json: j };
}
const geminiJSONText = (j) => {
  const raw = j?.candidates?.[0]?.content?.parts?.map(p => p.text || "").join("") || "";
  try { return JSON.parse(raw.replace(/^```(?:json)?|```$/g, "").trim()); } catch (e) { return null; }
};

// ---------- 🎬 Sales clip: script ----------
// Returns {hook, scenes:[{text, say}], cta, caption}
async function writeClipScript(product, opts = {}) {
  const secs = opts.seconds || 25;
  const prompt = `คุณคือครีเอเตอร์ทำคลิปสั้นขายของ (TikTok / Reels / Shopee Video) มือโปรในไทย
เขียนสคริปต์คลิปแนวตั้งยาวประมาณ ${secs} วินาที สำหรับสินค้านี้ เป็นภาษาไทย

ข้อมูลสินค้า:
ชื่อ: ${product.title}
ราคา: ${product.price ? product.price + " บาท" : "ไม่ระบุ"}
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
    script: {
      hook: String(o.hook || "").trim(),
      scenes: o.scenes.map(s => ({ text: String(s.text || "").trim(), say: String(s.say || "").trim() })).filter(s => s.text || s.say),
      cta: String(o.cta || "กดตะกร้าเลย 🛒").trim(),
      caption: String(o.caption || "").trim()
    }
  };
}

// No-AI script from the product data
function templateClipScript(product) {
  const name = (product.title || "").replace(/[\[【(（][^\]】)）]*[\]】)）]/g, " ").replace(/\s+/g, " ").trim();
  const short = [...name].slice(0, 26).join("");
  const scenes = [
    { text: "ของมันต้องมี! ✨", say: "ใครกำลังหา " + short + " อยู่ ดูตัวนี้เลย" },
    { text: short, say: name.slice(0, 80) }
  ];
  if (product.sold) scenes.push({ text: "ขายไปแล้ว " + product.sold.toLocaleString() + " ชิ้น 🔥", say: "ขายไปแล้วกว่า " + product.sold.toLocaleString() + " ชิ้น" });
  if (product.price) scenes.push({ text: "ราคาเพียง ฿" + product.price, say: "ราคาเพียง " + product.price + " บาทเท่านั้น" });
  scenes.push({ text: "กดตะกร้าเลย 🛒", say: "สนใจกดตะกร้าได้เลย ของมีจำนวนจำกัดนะ" });
  return { hook: "ของมันต้องมี!", scenes, cta: "กดตะกร้าเลย 🛒", caption: "✨ " + short + "\n🛒 กดตะกร้าได้เลย #ของดีบอกต่อ #รีวิวสินค้า #Shopee" };
}

// ---------- 🎬 Sales clip: voice-over (Gemini TTS) ----------
const DEFAULT_TTS_MODEL = "gemini-2.5-flash-preview-tts";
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
