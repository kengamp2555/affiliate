// Google Flow, page's own JS world: while AutoPost uploads product photos (html[data-ap-block-file="1"]),
// Flow's call to open the native file dialog is swallowed and the input is marked so flow-auto.js can fill it.
(() => {
  const orig = HTMLInputElement.prototype.click;
  HTMLInputElement.prototype.click = function () {
    if (this.type === "file" && document.documentElement.dataset.apBlockFile === "1") {
      this.setAttribute("data-ap-captured", "1");
      if (!this.isConnected) { this.style.display = "none"; document.body.appendChild(this); }
      return;
    }
    return orig.call(this);
  };
})();
