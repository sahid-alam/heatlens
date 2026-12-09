// Motion for the home and rankings pages. Everything here is optional: if this file fails to load,
// or the visitor asks for reduced motion, the pages show their final content straight away.
// Loaded in <head> (it is tiny) so the "motion" flag is set before the first paint.
(() => {
  const reduce = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;
  const canAnimate = !reduce && "IntersectionObserver" in window && "animate" in Element.prototype;
  if (canAnimate) document.documentElement.classList.add("motion");

  // ---------- thin progress bar in the heat colours, shown while the ward data loads ----------
  let bar = null, barAnim = null;
  function startBar() {
    if (!canAnimate || bar) return;
    bar = document.createElement("div");
    bar.className = "loadbar";
    bar.setAttribute("aria-hidden", "true");
    document.documentElement.appendChild(bar);
    barAnim = bar.animate([{ transform: "scaleX(0)" }, { transform: "scaleX(.85)" }],
      { duration: 2600, easing: "cubic-bezier(.1,.6,.2,1)", fill: "forwards" });
  }
  function endBar() {
    if (!bar) return;
    const b = bar; bar = null;
    const now = getComputedStyle(b).transform;
    barAnim.cancel();
    b.animate([{ transform: now === "none" ? "scaleX(0)" : now, opacity: 1 },
      { transform: "scaleX(1)", opacity: 1, offset: 0.55 }, { transform: "scaleX(1)", opacity: 0 }],
      { duration: 520, easing: "ease-out", fill: "forwards" }).onfinish = () => b.remove();
  }

  // ---------- skeleton placeholders, sized like the content that replaces them ----------
  const sk = (w, extra = "") => `<span class="sk ${extra}" style="width:${w}">&nbsp;</span>`;
  function skeletonRows(tbody, n) {
    if (!tbody) return;
    tbody.setAttribute("aria-busy", "true");
    tbody.innerHTML = Array.from({ length: n }, (_, i) => `<tr class="skrow" aria-hidden="true">
      <td class="num rank">${sk("1.6rem", "r")}</td>
      <th scope="row">${sk(`${7 + ((i * 3) % 5)}rem`, "wname")}${sk("3.5rem", "wno")}</th>
      <td>${sk("5.5rem")}</td><td class="num">${sk("4rem", "r")}</td><td class="num">${sk("4.5rem", "r")}</td>
      <td>${sk(`${8 + ((i * 7) % 4)}rem`)}</td><td>${sk("5.5rem")}</td></tr>`).join("");
  }
  function skeletonFindings(ul, n) {
    if (!ul) return;
    ul.setAttribute("aria-busy", "true");
    ul.innerHTML = Array.from({ length: n }, () =>
      `<li class="skli" aria-hidden="true">${sk("9rem", "h")}${sk("100%")}${sk("82%")}</li>`).join("");
  }
  const loaded = (el) => el && el.removeAttribute("aria-busy");

  // ---------- count-up: the number is already in the text; we replay it from zero ----------
  function countUp(el) {
    const final = el.textContent;
    const m = final.match(/[\d,]*\.?\d+/);
    if (!m) return;
    const to = parseFloat(m[0].replace(/,/g, ""));
    const dec = (m[0].split(".")[1] || "").length, comma = m[0].includes(",");
    const show = (v) => final.replace(m[0], comma
      ? v.toLocaleString("en-IN", { minimumFractionDigits: dec, maximumFractionDigits: dec }) : v.toFixed(dec));
    const t0 = performance.now(), dur = 1100;
    const step = (t) => {
      const p = Math.min(1, (t - t0) / dur);
      el.textContent = p < 1 ? show(to * (1 - Math.pow(1 - p, 3))) : final;
      if (p < 1) requestAnimationFrame(step);
    };
    el.textContent = show(0);
    requestAnimationFrame(step);
  }

  // ---------- scroll reveal and count-up, both driven by one observer ----------
  const io = canAnimate ? new IntersectionObserver((entries) => {
    let i = 0; // entries that arrive together are staggered
    for (const e of entries) {
      if (!e.isIntersecting) continue;
      const el = e.target;
      io.unobserve(el);
      if (el.classList.contains("cu")) { countUp(el); continue; }
      el.style.transitionDelay = `${Math.min(i++, 8) * 60}ms`;
      el.classList.add("in");
      el.addEventListener("transitionend", function done(ev) {
        if (ev.propertyName !== "opacity") return;
        el.removeEventListener("transitionend", done);
        el.removeAttribute("data-reveal"); el.removeAttribute("data-blur"); el.classList.remove("in"); el.style.transitionDelay = "";
      });
    }
  }, { threshold: 0.12, rootMargin: "0px 0px -6% 0px" }) : null;

  function scan(root = document) {
    if (!io) return;
    for (const el of root.querySelectorAll("[data-reveal]:not([data-seen]), [data-blur]:not([data-seen]), .cu:not([data-seen])")) {
      el.setAttribute("data-seen", ""); io.observe(el);
    }
  }

  // ---------- ward mosaic: wards appear coolest to hottest, so the pattern builds as you watch ----------
  function revealMosaic(svg, byTemp) {
    if (!canAnimate) return;
    const paths = [...svg.querySelectorAll("path")];
    const order = new Map(byTemp.map((id, i) => [String(id), i]));
    for (const p of paths) {
      const i = order.get(p.dataset.ward) ?? 0;
      p.animate([{ opacity: 0 }, { opacity: 1 }],
        { duration: 380, delay: 150 + (i / paths.length) * 1100, easing: "ease-out", fill: "backwards" });
    }
  }

  // ---------- table re-ordering (FLIP): rows glide to their new place instead of jumping ----------
  const rowId = (tr) => tr.querySelector('a[href*="ward="]')?.getAttribute("href") ?? null;
  function flip(tbody, update) {
    const before = new Map();
    if (canAnimate) for (const tr of tbody.rows) { const id = rowId(tr); if (id) before.set(id, tr.getBoundingClientRect().top); }
    update();
    if (!canAnimate) return;
    const vh = innerHeight;
    let fresh = 0;
    for (const tr of tbody.rows) {
      const id = rowId(tr);
      if (!id) continue;
      const top = tr.getBoundingClientRect().top;
      if (top > vh || top < -200) continue; // only what the reader can see
      const old = before.get(id);
      if (old == null || Math.abs(old - top) > vh) {
        tr.animate([{ opacity: 0, transform: "translateY(6px)" }, { opacity: 1, transform: "none" }],
          { duration: 280, delay: Math.min(fresh++, 12) * 22, easing: "ease-out", fill: "backwards" });
      } else if (Math.abs(old - top) > 1) {
        tr.animate([{ transform: `translateY(${old - top}px)` }, { transform: "none" }],
          { duration: 380, easing: "cubic-bezier(.2,.7,.2,1)" });
      }
    }
  }

  // ---------- header: once the masthead has scrolled away the nav condenses and shows the name ----------
  function condenseNav() {
    const nav = document.querySelector(".mainnav"), mast = document.querySelector(".masthead");
    if (!nav || !mast || !("IntersectionObserver" in window)) return;
    new IntersectionObserver(([e]) => nav.classList.toggle("stuck", !e.isIntersecting)).observe(mast);
  }

  startBar();
  document.addEventListener("DOMContentLoaded", () => { scan(); condenseNav(); });
  setTimeout(endBar, 15000); // never leave the bar hanging if the data call stalls

  window.HL = { skeletonRows, skeletonFindings, loaded, scan, revealMosaic, flip, done: endBar };
})();
