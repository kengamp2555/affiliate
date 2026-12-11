// Runs inside affiliate.shopee.co.th/offer/custom_link (injected by the background worker).
// Uses the page's own "ลิงก์ที่กำหนดเอง" form, because the API behind it needs signature
// headers that only Shopee's page code can create. Returns { link } or { error }.
async function affiliateLinkInPage(productUrl, subId) {
  const sleep = (ms) => new Promise(r => setTimeout(r, ms));
  if (/login|signin/i.test(location.href)) return { error: "login" };
  const setVal = (el, v) => {
    const proto = el.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, "value").set.call(el, v);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  };

  let ta = null;
  for (let i = 0; i < 50 && !ta; i++) {
    ta = [...document.querySelectorAll("textarea")].find(t => !t.disabled && !t.closest(".ant-modal"));
    if (!ta) {
      if (/login|signin/i.test(location.href)) return { error: "login" };
      await sleep(400);
    }
  }
  if (!ta) return { error: "หาช่องใส่ลิงก์ในหน้า Affiliate ไม่เจอ" };

  document.querySelector(".ant-modal-close")?.click();
  setVal(ta, productUrl);
  if (subId) {
    const sub = [...document.querySelectorAll("input")].find(i => /ตัวอย่าง|SportShoes/i.test(i.placeholder || ""));
    if (sub) setVal(sub, subId);
  }
  await sleep(300);
  const btn = [...document.querySelectorAll("button")]
    .find(b => b.innerText.replace(/\s/g, "") === "เอาลิงก์" && !b.closest(".ant-modal"));
  if (!btn) return { error: 'หาปุ่ม "เอา ลิงก์" ไม่เจอ' };
  btn.click();

  for (let i = 0; i < 40; i++) {
    await sleep(300);
    const out = [...document.querySelectorAll(".ant-modal textarea")].find(t => /s\.shopee\./.test(t.value));
    if (out) return { link: out.value.trim().split(/\s+/)[0] };
    const err = document.querySelector(".ant-message-error, .ant-form-item-explain-error");
    if (err && err.innerText.trim()) return { error: err.innerText.trim() };
  }
  return { error: "ไม่ได้รับลิงก์ภายในเวลาที่กำหนด" };
}
