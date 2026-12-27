/* oxlint-disable no-var, prefer-arrow-callback, unicorn/prefer-dom-node-append -- throwaway prototype, never merged (#475) */
// @ts-nocheck
// PROTOTYPE (#475), throwaway. Runs inside the real Book card view after it has drawn; the text is
// set with textContent only.
(function () {
  var P = window.PROTO; // {variant, text, open}
  document.body.dataset.variant = P.variant;
  function el(tag, cls, text) {
    var n = document.createElement(tag);
    n.className = cls || "";
    if (text) n.textContent = text;
    if (tag === "button") n.type = "button";
    return n;
  }
  function prose() {
    var d = el("div", "ptext");
    P.text.split(/\n+/).forEach(function (p) {
      if (p.trim()) d.appendChild(el("p", "", p.trim()));
    });
    return d;
  }
  function teaser() {
    var box = el("section", "pa-teaser"),
      text = prose(),
      more = el("button", "pbtn", "Show more");
    box.append(text, more);
    document.querySelector(".view-loaded .hero").after(box);
    text.classList.add("cut");
    if (text.scrollHeight <= text.clientHeight + 2) {
      text.classList.remove("cut");
      more.remove();
      return function () {};
    }
    more.onclick = function () {
      more.textContent = text.classList.toggle("cut") ? "Show more" : "Show less";
    };
    return more.onclick;
  }
  function flip() {
    var wrap = document.querySelector(".coverwrap"),
      front = document.getElementById("coverBtn");
    var f = el("div", "pb-flip"),
      back = el("div", "pb-back"),
      chip = el("button", "pb-chip", "About ↻"),
      close = el("button", "pbtn", "↻ Cover");
    back.append(prose(), close);
    front.removeAttribute("data-zoom"); // the click flips; "Full size" needs a home of its own
    front.append(chip);
    f.append(front, back);
    wrap.append(f);
    front.setAttribute("aria-label", "Turn the cover over to read the description");
    var toggle = function () {
      back.inert = !f.classList.toggle("open");
    };
    back.inert = true;
    front.onclick = toggle;
    close.onclick = toggle;
    return toggle;
  }
  function flap() {
    var hero = document.querySelector(".view-loaded .hero"),
      tab = el("button", "pc-tab", "About the book"),
      out = null;
    document.querySelector(".coverwrap").append(tab);
    var toggle = function () {
      if (out) {
        out.remove();
        out = null;
        hero.classList.remove("flap");
        return;
      }
      out = el("section", "pc-flap");
      var inner = el("div", "pc-in"),
        head = el("div", "pc-head"),
        close = el("button", "pbtn", "Back to details");
      head.append(el("span", "", "About the book"), close);
      inner.append(head, prose());
      out.append(inner);
      close.onclick = toggle;
      hero.append(out);
      hero.classList.add("flap");
    };
    tab.onclick = toggle;
    return toggle;
  }
  function start() {
    if (document.getElementById("w").dataset.state !== "loaded") return void setTimeout(start, 30);
    if (P.text) {
      var toggle = { A: teaser, B: flip, C: flap }[P.variant]();
      if (P.open) toggle();
    }
    document.body.dataset.drawn = "1";
  }
  start();
})();
