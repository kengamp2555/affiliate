// Minimal WebDriverAgent client: talks to WDA running on the iPhone over the USB (CoreDevice) tunnel.
// No Appium server needed. Used by post-shopee.mjs.
import fs from "node:fs";
import { execFileSync } from "node:child_process";

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// human-like pause: base ms ± 40 %
export const humanPause = (ms = 900) => sleep(Math.round(ms * (0.6 + Math.random() * 0.8)));

// First connected physical iPhone: { udid, tunnelIP }
export function findPhone() {
  const list = execFileSync("xcrun", ["devicectl", "list", "devices"], { encoding: "utf8" });
  const line = list.split("\n").find((l) => /\bconnected\b/.test(l) && /iPhone/.test(l) && /physical/.test(l));
  const udid = line && (line.match(/\b[0-9A-F]{8}-[0-9A-F]{16}\b/i) || [])[0];
  if (!udid) throw new Error("ไม่เจอ iPhone — เสียบสายและปลดล็อกจอ iPhone ก่อน");
  const info = execFileSync("xcrun", ["devicectl", "device", "info", "details", "--device", udid], { encoding: "utf8" });
  const tunnelIP = (info.match(/Tunnel IP Address:\s*(\S+)/) || [])[1];
  return { udid, tunnelIP };
}

export class WDA {
  constructor(base) { this.base = base; this.sid = null; }
  async call(method, path, body) {
    const r = await fetch(this.base + path, {
      method, headers: { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(180000),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || (j.value && j.value.error)) throw new Error(`${method} ${path}: ${j.value?.message || j.value?.error || r.status}`);
    return j.value;
  }
  s(path) { return `/session/${this.sid}${path}`; }
  async open() {
    const v = await this.call("POST", "/session", { capabilities: { alwaysMatch: { shouldWaitForQuiescence: false } } });
    this.sid = v.sessionId || (await this.call("GET", "/status")).sessionId;
    // Shopee pages keep animating (video previews) → never wait for "idle" before an action
    // useFirstMatch: stop at the first hit instead of walking the whole screen (much faster finds)
    await this.call("POST", this.s("/appium/settings"), { settings: { waitForIdleTimeout: 0, animationCoolOffTimeout: 0, useFirstMatch: true } }).catch(() => {});
    return this;
  }
  // true while the lock screen / passcode keypad is up
  async isLocked() { try { return !!(await this.call("GET", "/wda/locked")); } catch { return false; } }
  // wakes the screen; with a passcode set this only brings up the keypad
  wake() { return this.call("POST", "/wda/unlock", {}).catch(() => null); }
  static async alive(base) {
    try { const r = await fetch(base + "/status", { signal: AbortSignal.timeout(3000) }); return r.ok; } catch { return false; }
  }
  async close() { try { await this.call("DELETE", this.s("")); } catch {} }
  activate(bundleId) { return this.call("POST", this.s("/wda/apps/activate"), { bundleId }); }
  terminate(bundleId) { return this.call("POST", this.s("/wda/apps/terminate"), { bundleId }).catch(() => null); }
  source() { return this.call("GET", this.s("/source")); }
  async screenshot(file) { const b = await this.call("GET", this.s("/screenshot")); if (file) fs.writeFileSync(file, Buffer.from(b, "base64")); return b; }
  size() { return this.call("GET", this.s("/window/size")); }
  async find(using, value) { try { const v = await this.call("POST", this.s("/element"), { using, value }); return v.ELEMENT || v["element-6066-11e4-a52e-4f735466cecf"]; } catch { return null; } }
  async findAll(using, value) { try { const v = await this.call("POST", this.s("/elements"), { using, value }); return v.map((e) => e.ELEMENT || e["element-6066-11e4-a52e-4f735466cecf"]); } catch { return []; } }
  click(el) { return this.call("POST", this.s(`/element/${el}/click`), {}); }
  rect(el) { return this.call("GET", this.s(`/element/${el}/rect`)); }
  attr(el, name) { return this.call("GET", this.s(`/element/${el}/attribute/${name}`)).catch(() => null); }
  type(el, text) { return this.call("POST", this.s(`/element/${el}/value`), { value: [...text] }); }
  // tap at a point, nudged by a few px so taps are never pixel-identical
  tap(x, y) { const j = () => Math.round((Math.random() - 0.5) * 6); return this.call("POST", this.s("/wda/tap"), { x: Math.round(x) + j(), y: Math.round(y) + j() }); }
  async tapEl(el) { const r = await this.rect(el); return this.tap(r.x + r.width / 2, r.y + r.height / 2); }
  alertText() { return this.call("GET", this.s("/alert/text")).catch(() => null); }
  // NSPredicate queries (or class chains starting with **/), first match wins; null on timeout
  async waitFor(queries, ms = 15000) {
    const end = Date.now() + ms;
    do {
      for (const q of [].concat(queries)) {
        const el = await this.find(q.startsWith("**/") ? "class chain" : "predicate string", q);
        if (el) return el;
      }
      await sleep(400);
    } while (Date.now() < end);
    return null;
  }
  // all elements matching a predicate, with their rects
  async rects(pred) {
    const els = await this.findAll("predicate string", pred);
    const out = [];
    for (const el of els) out.push({ el, ...(await this.rect(el)) });
    return out;
  }
}
