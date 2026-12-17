// Finished clips (video blobs) kept in IndexedDB so they can be posted later from the queue.
// Used by clip.js (page), sidepanel.js and background.js (service worker).
const CLIP_TARGETS = {
  fbreels:  { name: "Facebook Reels", icon: "📘" },
  telegram: { name: "มือถือ (Telegram → Shopee Video)", icon: "📱" },
  shopeeip: { name: "Shopee Video (iPhone ต่อ Mac)", icon: "📱" },
  both:     { name: "Facebook Reels + Shopee Video", icon: "📘📱" }   // queue only: shopeeip then fbreels
};

function clipDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open("autopost-clips", 1);
    req.onupgradeneeded = () => req.result.createObjectStore("clips", { keyPath: "id" });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function clipTx(mode, fn) {
  const db = await clipDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("clips", mode);
    const out = fn(tx.objectStore("clips"));
    tx.oncomplete = () => { db.close(); resolve(out?.result); };
    tx.onerror = () => { db.close(); reject(tx.error); };
  });
}
// rec: {id, productId, title, blob, mime, caption, link, image, at}
const putClip = (rec) => clipTx("readwrite", s => s.put(rec));
const getClip = (id) => clipTx("readonly", s => s.get(id));
const delClip = (id) => clipTx("readwrite", s => s.delete(id));
async function pruneClips(keep = 40) {
  const all = await clipTx("readonly", s => s.getAll());
  const old = (all || []).sort((a, b) => b.at - a.at).slice(keep);
  for (const c of old) await delClip(c.id);
}
// 🧑 presenter clips made in Google Flow, per product: {id, pid, name, blob, on, at}
function flowDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open("autopost-flow", 1);
    req.onupgradeneeded = () => req.result.createObjectStore("vids", { keyPath: "id" });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function flowTx(mode, fn) {
  const db = await flowDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("vids", mode);
    const out = fn(tx.objectStore("vids"));
    tx.oncomplete = () => { db.close(); resolve(out?.result); };
    tx.onerror = () => { db.close(); reject(tx.error); };
  });
}
async function flowPut(rec) {
  await flowTx("readwrite", st => st.put(rec));
  const all = (await flowTx("readonly", st => st.getAll())) || [];
  for (const r of all.sort((a, b) => b.at - a.at).slice(60)) await flowTx("readwrite", st => st.delete(r.id));
}
const clipPostText = (c) => [c.caption || "", c.link ? "🛒 " + c.link : ""].filter(Boolean).join("\n\n");

// ---------- 📱 Telegram (bot sends the clip to the owner's phone → share into the Shopee app) ----------
async function tgSettings() {
  const { settings = {} } = await chrome.storage.local.get("settings");
  return { token: (settings.tgToken || "").trim(), chat: String(settings.tgChat || "").trim() };
}
async function tgCall(method, body, token) {
  const r = await fetch(`https://api.telegram.org/bot${token}/${method}`, { method: "POST", body });
  const j = await r.json().catch(() => ({}));
  if (!j.ok) throw new Error(j.description || ("Telegram ตอบ " + r.status));
  return j.result;
}
// Finds the chat id of whoever last messaged the bot (owner sends /start first)
async function tgFindChat(token) {
  const res = await tgCall("getUpdates", new URLSearchParams({ limit: "20" }), token);
  const m = [...res].reverse().map(u => u.message || u.channel_post || u.my_chat_member).find(Boolean);
  if (!m) throw new Error("ยังไม่เจอข้อความ — เปิดแชตบอทใน Telegram แล้วพิมพ์ /start ก่อน แล้วกดใหม่");
  return { id: String(m.chat.id), name: m.chat.first_name || m.chat.title || m.chat.username || "" };
}
async function tgSendText(text) {
  const { token, chat } = await tgSettings();
  if (!token || !chat) throw new Error("ยังไม่ได้ตั้งค่า Telegram (แท็บ ⚙️)");
  return tgCall("sendMessage", new URLSearchParams({ chat_id: chat, text, disable_web_page_preview: "true" }), token);
}
async function tgSendClip(c) {
  const { token, chat } = await tgSettings();
  if (!token || !chat) throw new Error("ยังไม่ได้ตั้งค่า Telegram (แท็บ ⚙️ → 📱 ส่งคลิปเข้ามือถือ)");
  const ext = /mp4/.test(c.mime || c.blob.type) ? "mp4" : "webm";
  const fd = new FormData();
  fd.append("chat_id", chat);
  fd.append("supports_streaming", "true");
  fd.append("caption", [...clipPostText(c)].slice(0, 1000).join(""));
  fd.append("video", c.blob, `clip-${c.productId || c.id}.${ext}`);
  await tgCall("sendVideo", fd, token);
  // Second message: what to tag in the Shopee app ("ปักตะกร้า")
  await tgSendText(`🛒 ปักตะกร้าใน Shopee Video: ค้นหาสินค้า\n${c.title}` + (c.link ? `\n\nลิงก์: ${c.link}` : ""));
}
