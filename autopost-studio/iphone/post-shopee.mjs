// Posts a clip to Shopee Video on the owner's iPhone (USB) — run by the Native Messaging host (tools/host.sh).
// usage: node post-shopee.mjs job.json
//   job = { id, file, link, caption, auto, aiLabel }
// Steps: copy the clip into the "AutoPost Drop" helper app → it saves it to Photos → start WebDriverAgent →
// Shopee: Live & Video → create → คลังภาพ → newest clip (วิดีโอ tab only if that tap misses) → ถัดไป ×2 → เพิ่มสินค้า → 🔗 link → นำเข้า →
// เลือกทั้งหมด → เพิ่ม → caption → (AI label) → โพสต์ only when job.auto.
// Progress goes to ~/AutoPostPhone/status.json (read by host.sh "shopeeStatus").
// Machine-specific values (Apple team id, bundle ids, WDA project path) live in ~/AutoPostPhone/config.json.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, execFile, execFileSync } from "node:child_process";
import { promisify } from "node:util";
import { WDA, findPhone, sleep, humanPause } from "./wda.mjs";

const PHONE = path.join(os.homedir(), "AutoPostPhone");
const STATUS = path.join(PHONE, "status.json");
const SHOPEE = "com.beeasy.shopee.th";
const cfg = JSON.parse(fs.readFileSync(path.join(PHONE, "config.json"), "utf8"));
const job = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));

const log = (...a) => fs.appendFileSync(path.join(PHONE, "post.log"), `${new Date().toISOString()} [${job.id}] ${a.join(" ")}\n`);
function status(state, msg, extra = {}) {
  fs.writeFileSync(STATUS, JSON.stringify({ jobId: job.id, state, msg, at: Date.now(), ...extra }));
  log(state, msg);
}
function xc(args, opts = {}) {
  try { return execFileSync("xcrun", args, { encoding: "utf8", timeout: 180000, stdio: ["ignore", "pipe", "pipe"], ...opts }); }
  catch (e) { throw new Error(`devicectl ${args[1]} ${args[2]}: ` + String(e.stderr || e.stdout || e.message).trim().split("\n").slice(-3).join(" ")); }
}

// ---------- 1. clip → iPhone Photos (via the AutoPost Drop helper app) ----------
function buildDrop(udid) {
  status("running", "เซ็นแอปตัวช่วยใหม่ (ทุก 7 วัน)…");
  execFileSync("xcodebuild", ["-project", path.join(PHONE, "drop/AutoPostDrop.xcodeproj"), "-scheme", "AutoPostDrop",
    "-destination", "id=" + udid, "-derivedDataPath", path.join(PHONE, "drop-build"), "-allowProvisioningUpdates",
    "DEVELOPMENT_TEAM=" + cfg.team, "build"],
    { stdio: "ignore", timeout: 600000 });
  xc(["devicectl", "device", "install", "app", "--device", udid, path.join(PHONE, "drop-build/Build/Products/Debug-iphoneos/AutoPostDrop.app")]);
}
// Always re-encode: Chrome's MediaRecorder mp4 (fragmented, variable frame rate,
// full-range yuvj420p) shows a blank thumbnail in Shopee ("โหลดข้อมูลไม่สำเร็จ").
// Runs while WebDriverAgent starts (no phone needed).
async function encodeClip(file) {
  // the download may still be landing: wait until the file is there and its size stops changing
  let last = -1;
  for (let i = 0; i < 20; i++) {
    const n = fs.existsSync(file) ? fs.statSync(file).size : 0;
    if (n > 0 && n === last) break;
    last = n; await sleep(500);
  }
  if (!(last > 0)) throw new Error("ไม่เจอไฟล์คลิป " + file);
  const src = path.join(PHONE, `clip-${job.id}.mp4`);
  await promisify(execFile)(cfg.ffmpeg || "ffmpeg", ["-y", "-loglevel", "error", "-i", file,
    "-map", "0:v:0", "-map", "0:a:0?",
    "-c:v", "libx264", "-preset", "veryfast", "-profile:v", "high", "-level", "4.0",
    "-pix_fmt", "yuv420p", "-color_range", "tv", "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709",
    "-r", "30", "-fps_mode", "cfr", "-crf", "21", "-maxrate", "6M", "-bufsize", "12M",
    "-c:a", "aac", "-b:a", "128k", "-ar", "44100", "-ac", "2",
    "-movflags", "+faststart", src], { timeout: 300000 })
    .catch((e) => { throw new Error("แปลงไฟล์คลิปไม่ได้ (ไฟล์เสีย/ยังโหลดไม่เสร็จ): " + String(e.stderr || e.message).trim().split("\n")[0]); });
  return src;
}
async function dropClip(udid, src) {
  const dest = `Documents/inbox/ap-${job.id}.mp4`;
  const cont = ["--domain-type", "appDataContainer", "--domain-identifier", cfg.dropBundle];
  const run = () => {
    xc(["devicectl", "device", "copy", "to", "--device", udid, ...cont, "--source", src, "--destination", dest]);
    xc(["devicectl", "device", "process", "launch", "--device", udid, "--terminate-existing", cfg.dropBundle]);
  };
  // the copy fails while the phone is locked / waking up → retry a few times before assuming the app expired
  let err = null;
  for (let i = 0; i < 3; i++) {
    try { run(); err = null; break; } catch (e) { err = e; log("drop try", i + 1, e.message); await sleep(4000); }
  }
  if (err) {
    if (/locked|passcode|unlock/i.test(err.message)) throw new Error("ปลดล็อกจอ iPhone แล้วลองใหม่");
    buildDrop(udid); run();
  }
  const t0 = Date.now() / 1000 - 5;
  const out = path.join(PHONE, "drop-result.json");
  for (let i = 0; i < 30; i++) {
    await sleep(1000);
    try {
      fs.rmSync(out, { force: true });
      xc(["devicectl", "device", "copy", "from", "--device", udid, ...cont, "--source", "Documents/result.json", "--destination", out]);
      const r = JSON.parse(fs.readFileSync(out, "utf8"));
      if (r.at >= t0) {
        if (r.saved?.includes(`ap-${job.id}.mp4`)) return;
        if (r.error) throw new Error("บันทึกคลิปลงอัลบั้มไม่ได้: " + r.error);
      }
    } catch (e) { if (/บันทึกคลิป/.test(e.message)) throw e; }
  }
  throw new Error("แอป AutoPost Drop ไม่ตอบ — ปลดล็อกจอ iPhone แล้วลองใหม่");
}

// ---------- 2. WebDriverAgent ----------
function wdaArgs(udid, action) {
  return [action, "-project", cfg.wdaProject, "-scheme", "WebDriverAgentRunner", "-destination", "id=" + udid,
    "-derivedDataPath", path.join(PHONE, "wda-build"), "-allowProvisioningUpdates",
    "DEVELOPMENT_TEAM=" + cfg.team, "PRODUCT_BUNDLE_IDENTIFIER=" + cfg.wdaBundle];
}
// WebDriverAgent stays running after a job (detached xcodebuild): starting it costs ~15 s and every start
// re-enables iOS "automation mode", which asks for the passcode when the phone was locked.
const WDA_PID = path.join(PHONE, "wda.pid");
function killOldWDA() {
  try { process.kill(-Number(fs.readFileSync(WDA_PID, "utf8")), "SIGTERM"); } catch {}
  try { process.kill(Number(fs.readFileSync(WDA_PID, "utf8")), "SIGTERM"); } catch {}
  fs.rmSync(WDA_PID, { force: true });
}
function startWDA(udid) {
  killOldWDA();
  const logFile = path.join(PHONE, "wda-run.log");
  fs.writeFileSync(logFile, "");
  const fd = fs.openSync(logFile, "a");
  const proc = spawn("xcodebuild", wdaArgs(udid, "test-without-building"), { stdio: ["ignore", fd, fd], detached: true });
  proc.unref();
  fs.writeFileSync(WDA_PID, String(proc.pid));
  return new Promise((resolve, reject) => {
    const t = setInterval(() => {
      const txt = fs.readFileSync(logFile, "utf8");
      if (/ServerURLHere/.test(txt)) { clearInterval(t); clearTimeout(giveUp); resolve(proc); }
      else if (/Testing failed|\*\* TEST EXECUTE FAILED|BUILD FAILED/.test(txt) || proc.exitCode !== null) {
        clearInterval(t); clearTimeout(giveUp); killOldWDA();
        reject(new Error((txt.match(/(not trusted|expired|Timed out while enabling automation mode|Unable to launch[^\n]*|error:[^\n]*|Locked[^\n]*)/i) || [, "WDA failed"])[1]));
      }
    }, 700);
    const giveUp = setTimeout(() => { clearInterval(t); killOldWDA(); reject(new Error("WDA start timeout")); }, 150000);
  });
}
async function wda(udid, base) {
  if (base && await WDA.alive(base)) { log("WDA: reuse"); return; }
  try { return await startWDA(udid); }
  catch (e) {
    log("WDA:", e.message);
    if (/not trusted/i.test(e.message)) throw new Error("iPhone ยังไม่เชื่อถือแอปผู้พัฒนา: ตั้งค่า → ทั่วไป → การจัดการ VPN และอุปกรณ์ → เชื่อถือ");
    if (/automation mode|Locked/i.test(e.message)) throw new Error("ปลดล็อกจอ iPhone (ใส่รหัส) แล้วลองใหม่ — และเปิด ตั้งค่า → นักพัฒนา → Enable UI Automation");
    status("running", "เซ็นตัวควบคุม iPhone ใหม่ (ทุก 7 วัน)…");
    execFileSync("xcodebuild", wdaArgs(udid, "build-for-testing"), { stdio: "ignore", timeout: 900000 });
    return await startWDA(udid);
  }
}
// locked phone: wake the screen (passcode keypad) and wait ≤2 min for the owner to unlock it
async function waitUnlocked(p) {
  if (!(await p.isLocked())) return;
  await p.wake();
  status("running", "🔒 iPhone ล็อกอยู่ — ปลดล็อกจอ (ใส่รหัส) ภายใน 2 นาที แล้วระบบจะทำต่อเอง");
  for (let i = 0; i < 60; i++) {
    await sleep(2000);
    if (!(await p.isLocked())) { await sleep(800); return; }
  }
  throw new Error("iPhone ล็อกจออยู่ — ตั้ง ตั้งค่า → จอภาพและความสว่าง → ล็อกอัตโนมัติ → ไม่เลย (ตอนเสียบสายไว้) แล้วลองใหม่");
}

// ---------- 3. Shopee app ----------
const lbl = (t) => `label == "${t}" AND visible == 1`;
async function must(p, q, what, ms = 15000) {
  const el = await p.waitFor(q, ms);
  if (!el) { await p.screenshot(path.join(PHONE, "fail.png")).catch(() => {}); throw new Error("ไม่เจอ " + what + " ในแอป Shopee (ดูภาพ ~/AutoPostPhone/fail.png)"); }
  return el;
}
// tap something until the expected screen shows up (the app ignores taps while a screen is still loading)
async function tapUntil(p, tap, expect, what, tries = 4) {
  for (let i = 0; i < tries; i++) {
    await tap();
    const el = await p.waitFor(expect, 4000 + i * 2000);
    if (el) return el;
  }
  await p.screenshot(path.join(PHONE, "fail.png")).catch(() => {});
  throw new Error("เปิด " + what + " ไม่ได้ (ดูภาพ ~/AutoPostPhone/fail.png)");
}
async function shopee(p) {
  status("running", "เปิดแอป Shopee…");
  await p.terminate(SHOPEE); await humanPause(1000);
  await p.activate(SHOPEE).catch(async () => { await p.close(); await p.open(); await p.activate(SHOPEE); });
  await humanPause(1200);
  const size = await p.size().catch(async () => { await p.close(); await p.open(); return p.size(); });
  const { width: W, height: H } = size;
  const sx = W / 393, sy = H / 852;                       // coordinates measured on a 393×852 screen
  const at = (x, y) => p.tap(x * sx, y * sy);
  const liveTab = await must(p, [lbl("Live & Video"), 'type == "XCUIElementTypeStaticText" AND label CONTAINS "Video" AND visible == 1'], "แท็บ Live & Video", 20000);
  await humanPause(800);
  // the app may still be starting up and ignore the first tap → tap until the create button shows
  const lr = await p.rect(liveTab);
  const create = await tapUntil(p, () => p.tap(lr.x + lr.width / 2, lr.y + lr.height / 2), 'name == "click top right create icon"', "แท็บ Live & Video");
  await humanPause(800);
  const gal = await tapUntil(p, () => p.tapEl(create), lbl("คลังภาพ"), "หน้ากล้องของ Shopee");
  await humanPause(1000);

  status("running", "เลือกคลิปจากคลังภาพ…");
  const gr = await p.rect(gal);                          // tap the thumbnail above the "คลังภาพ" label
  await tapUntil(p, () => p.tap(gr.x + gr.width / 2, gr.y - 20 * sy), 'type == "XCUIElementTypeButton" AND label == "ถัดไป" AND visible == 1', "คลังภาพ");
  await humanPause(800);
  // the clip was just saved, so it is the newest item: tick its circle straight away;
  // only when that does not take, switch to the "วิดีโอ" tab and tick again
  const picked = 'type == "XCUIElementTypeButton" AND label BEGINSWITH "ถัดไป (" AND visible == 1';   // "ถัดไป (1)"
  await at(81, 174);                                     // selection circle of the newest item
  let nextBtn = await p.waitFor(picked, 2500);
  if (!nextBtn) {
    log("pick: first tap missed, using the วิดีโอ tab");
    const vidTab = (await p.rects('type == "XCUIElementTypeButton" AND label == "วิดีโอ" AND visible == 1')).find((r) => r.y < 250 * sy);
    if (vidTab) { await p.tap(vidTab.x + vidTab.width / 2, vidTab.y + vidTab.height / 2); await humanPause(1200); }
    await at(81, 174);
    nextBtn = await must(p, picked, "ปุ่มถัดไป (1) — เลือกคลิปไม่ติด");
  }
  await humanPause(500);
  await p.tapEl(nextBtn);
  await must(p, [lbl("ตัด"), lbl("ฟิลเตอร์")], "หน้าตัดต่อ", 30000);
  await humanPause(800);
  await p.tapEl(await must(p, 'type == "XCUIElementTypeButton" AND label == "ถัดไป" AND visible == 1', "ปุ่มถัดไป (ตัดต่อ)"));
  await must(p, lbl("เพิ่มแคปชั่น"), "หน้าเพิ่มแคปชั่น", 30000);
  await humanPause(900);

  let product = "";
  if (job.link) {
    status("running", "ปักตะกร้าสินค้าจากลิงก์…");
    // "เพิ่มสินค้า" row (its label is on the caption page too, so it cannot tell that the page opened)
    await at(275, 293); await humanPause(1500);
    await tapUntil(p, () => at(365, 76), lbl("กรอกลิงก์สินค้า"), "หน้ากรอกลิงก์สินค้า");  // 🔗 enter product links
    await humanPause(500);
    const box = await must(p, 'type == "XCUIElementTypeTextView" AND visible == 1', "ช่องลิงก์สินค้า");
    await p.click(box); await humanPause(800);
    await p.type(box, job.link); await humanPause(1200);
    await p.tapEl(await must(p, lbl("นำเข้า"), "ปุ่มนำเข้า"));
    // wait for the imported product row (has a ฿ price)
    // the imported product shows up as one row element whose label holds "name ฿price [ขายแล้ว n ชิ้น]"
    const row = await p.waitFor('label CONTAINS "฿" AND NOT (label CONTAINS "รายการสินค้า") AND NOT (label CONTAINS "click to get back") AND visible == 1', 20000);
    if (!row) throw new Error("ลิงก์นี้นำเข้าสินค้าไม่ได้ (ลิงก์ผิด หรือสินค้าไม่อยู่ในโปรแกรม Affiliate)");
    product = String(await p.attr(row, "label") || "").replace(/^.*รายการสินค้า\s*/, "").split("฿")[0].trim();
    await humanPause(1000);
    await p.tapEl(await must(p, lbl("เลือกทั้งหมด"), "ปุ่มเลือกทั้งหมด")); await humanPause(900);
    // bottom button: "เพิ่ม" (may read "เพิ่ม (1)" once something is ticked)
    const add = (await p.rects('label BEGINSWITH "เพิ่ม" AND NOT (label CONTAINS "สินค้า") AND visible == 1'))
      .filter((r) => r.y > 650 * sy && r.height < 80).sort((a, b) => a.width - b.width)[0];
    if (!add) throw new Error("ไม่เจอปุ่ม เพิ่ม สินค้า");
    await p.tap(add.x + add.width / 2, add.y + add.height / 2);
    await must(p, lbl("เพิ่มแคปชั่น"), "หน้าเพิ่มแคปชั่น (หลังเพิ่มสินค้า)", 20000);
    const price = await p.waitFor('type == "XCUIElementTypeStaticText" AND label BEGINSWITH "฿" AND visible == 1', 8000);
    if (!price) throw new Error("ใส่สินค้าไม่สำเร็จ (ไม่เห็นสินค้าในหน้าโพสต์)");
    await humanPause(1200);
  }

  if (job.caption) {
    status("running", "ใส่แคปชัน…");
    const tv = await must(p, 'type == "XCUIElementTypeTextView" AND visible == 1', "ช่องแคปชัน");
    await p.click(tv); await humanPause(800);
    // a trailing space ends the last #hashtag, otherwise Shopee keeps its hashtag suggestion list open over the page
    await p.type(tv, job.caption.trimEnd() + " "); await humanPause(1200);
    const postBtn = 'type == "XCUIElementTypeButton" AND label == "โพสต์" AND visible == 1';
    for (let i = 0; i < 3 && !(await p.find("predicate string", postBtn)); i++) {
      const done = await p.find("predicate string", `(label == "เสร็จสิ้น" OR label == "Done" OR label == "เสร็จ") AND visible == 1`);
      if (done) await p.click(done); else await at(196, 72);   // tap the title bar to close the keyboard / list
      await humanPause(1000);
    }
  }

  if (job.aiLabel !== false) {                           // "ระบุว่าเป็นเนื้อหาที่สร้างโดย AI" (AI voice / script)
    const t = await p.waitFor('label CONTAINS "สร้างโดย AI" AND visible == 1', 3000);
    if (t) {
      const tr = await p.rect(t);
      const sw = (await p.rects('type == "XCUIElementTypeSwitch" AND visible == 1')).sort((a, b) => Math.abs(a.y - tr.y) - Math.abs(b.y - tr.y))[0];
      if (sw && Math.abs(sw.y - tr.y) < 80 * sy && String(await p.attr(sw.el, "value")) !== "1") { await p.click(sw.el); await humanPause(1200); }
    }
  }

  await must(p, 'type == "XCUIElementTypeButton" AND label == "โพสต์" AND visible == 1', "ปุ่มโพสต์ (มีอะไรบังหน้าจออยู่)", 5000);
  if (!job.auto) return { state: "ready", msg: "พร้อมโพสต์แล้ว — ตรวจบน iPhone แล้วกด โพสต์ เอง", product };
  status("running", "กดโพสต์…");
  await humanPause(2000);
  await p.tapEl(await must(p, 'type == "XCUIElementTypeButton" AND label == "โพสต์" AND visible == 1', "ปุ่มโพสต์"));
  for (let i = 0; i < 40; i++) {                         // the caption page closes once Shopee accepts the post
    await sleep(1500);
    if (!(await p.find("predicate string", lbl("เพิ่มแคปชั่น")))) return { state: "posted", msg: "โพสต์ Shopee Video แล้ว", product };
  }
  throw new Error("กดโพสต์แล้วแต่หน้าโพสต์ไม่ปิด — ดูบน iPhone");
}

// ---------- main ----------
const LOCK = path.join(PHONE, "job.lock");
let p = null, locked = false;
try {
  try { fs.mkdirSync(LOCK); } catch {
    if (Date.now() - fs.statSync(LOCK).mtimeMs < 15 * 60e3) throw new Error("มีงานโพสต์ iPhone ค้างอยู่ รอให้เสร็จก่อน");
  }
  locked = true;
  status("running", "หา iPhone…");
  const { udid, tunnelIP } = findPhone();
  if (!fs.existsSync(job.file)) await sleep(2000);
  if (!fs.existsSync(job.file)) throw new Error("ไม่เจอไฟล์คลิป " + job.file);
  status("running", "เตรียมคลิป + เปิดตัวควบคุม iPhone…");
  // encode on the Mac while WebDriverAgent starts (or is reused)
  const base = tunnelIP ? `http://[${tunnelIP}]:8100` : "";
  const [src] = await Promise.all([encodeClip(job.file), wda(udid, base)]);
  const ip = tunnelIP || findPhone().tunnelIP;
  const w0 = await new WDA(`http://[${ip}]:8100`).open();
  await waitUnlocked(w0);
  await w0.close();
  status("running", "ส่งคลิปเข้าอัลบั้ม iPhone…");
  await dropClip(udid, src);
  // a fresh session: one opened earlier stays bound to the app that was in front then (lock screen / old app)
  p = await new WDA(`http://[${ip}]:8100`).open();
  let r;
  try { r = await shopee(p); }
  catch (e) {
    // a WebDriverAgent kept from an earlier job can lose iOS's UI-automation permission
    // ("Not authorized for performing UI testing actions") → start a fresh one and run the steps again
    if (!/Not authorized for performing UI testing|XCTDaemonErrorDomain/i.test(e.message)) throw e;
    log("WDA lost authorization → restart");
    status("running", "เริ่มตัวควบคุม iPhone ใหม่ (สิทธิ์เดิมหมดอายุ)…");
    await p.close();
    await wda(udid, "");
    const w1 = await new WDA(`http://[${ip}]:8100`).open();
    await waitUnlocked(w1);
    await w1.close();
    p = await new WDA(`http://[${ip}]:8100`).open();
    r = await shopee(p);
  }
  status(r.state, r.msg, { product: r.product });
} catch (e) {
  status("error", String(e.message || e));
} finally {
  if (p) await p.close();                                // WebDriverAgent itself keeps running for the next job
  if (locked) fs.rmSync(LOCK, { recursive: true, force: true });
  if (job.file.startsWith(path.join(os.homedir(), "Downloads/AutoPostClips/iphone/"))) fs.rmSync(job.file, { force: true });
  fs.rmSync(path.join(PHONE, `clip-${job.id}.mp4`), { force: true });
}
