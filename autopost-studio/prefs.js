// Remembers the last value of form controls (selects, checkboxes, number boxes) per page, in chrome.storage.local "uiPrefs".
// Usage: rememberUI("clip", ["tone", "voice", ...])  → restores now, saves on every change.
async function rememberUI(page, ids) {
  const { uiPrefs = {} } = await chrome.storage.local.get("uiPrefs");
  const saved = uiPrefs[page] || {};
  for (const id of ids) {
    const el = document.getElementById(id);
    if (!el) continue;
    if (id in saved) {
      const v = saved[id];
      const now = el.type === "checkbox" ? el.checked : el.value;
      if (el.type === "checkbox") el.checked = !!v;
      else if (el.tagName !== "SELECT" || [...el.options].some(o => o.value === String(v))) el.value = v;
      if ((el.type === "checkbox" ? el.checked : el.value) !== now) {
        el.dispatchEvent(new Event("input", { bubbles: true }));
        el.dispatchEvent(new Event("change", { bubbles: true }));
      }
    }
    const save = async () => {
      const { uiPrefs: cur = {} } = await chrome.storage.local.get("uiPrefs");
      cur[page] = { ...(cur[page] || {}), [id]: el.type === "checkbox" ? el.checked : el.value };
      await chrome.storage.local.set({ uiPrefs: cur });
    };
    el.addEventListener("change", save);
    if (el.type === "number" || el.type === "text") el.addEventListener("input", save);
  }
}
