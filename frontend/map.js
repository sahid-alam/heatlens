// Heat map page: the ward choropleth, the priority list and each ward's card.
// Open a ward directly with map.html#ward=<number>. Shared helpers live in common.js.

const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
let layerById = new Map();
let current, wardsLayer, selected = null, view = "list", showAll = false;

const panel = document.getElementById("panel");
const map = L.map("map", { zoomSnap: 0.5 }).setView([12.97, 77.59], 11);
L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
  maxZoom: 18,
  attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
}).addTo(map);

// ---------- ward card ----------

// City average + each driver = the model's estimate (SHAP). Tiny effects are left out.
function waterfall(w) {
  const total = Object.keys(DRIVERS).reduce((s, k) => s + (w[k] ?? 0), 0);
  const base = w.lst_pred - total;
  const steps = [];
  let at = base;
  for (const [k, label] of Object.entries(DRIVERS)) {
    if (w[k] == null || Math.abs(w[k]) < 0.05) continue;
    steps.push({ label, v: w[k], from: at, to: at + w[k] });
    at += w[k];
  }
  const ends = [base, w.lst_pred, w.lst_c, ...steps.flatMap((s) => [s.from, s.to])];
  const lo = Math.floor(Math.min(...ends) - 0.5), hi = Math.ceil(Math.max(...ends) + 0.3);
  const x = (v) => ((v - lo) / (hi - lo)) * 100;
  const bar = (cls, a, b) => `<span class="${cls}" style="left:${x(Math.min(a, b))}%;width:${Math.abs(x(b) - x(a))}%"></span>`;
  const row = (label, track, value, cls = "") =>
    `<dt class="${cls}">${label}</dt><dd class="${cls}">${value}</dd><dd class="track" aria-hidden="true">${track}</dd>`;

  const greenHidden = !steps.some((s) => s.label === "Green cover");
  return `<dl class="fall">
      ${row("City average", bar("base", lo, base), `${base.toFixed(1)} °C`)}
      ${steps.map((s) => row(s.label, bar(s.v > 0 ? "up" : "down", s.from, s.to), `${signed(s.v)} °C`)).join("")}
      ${row("This ward", bar("total", lo, w.lst_pred) + `<span class="measured" style="left:${x(w.lst_c)}%"></span>`,
        `${w.lst_pred.toFixed(1)} °C`, "sum")}
    </dl>
    <p class="note">Bars start at ${lo} °C. Red adds heat, blue removes it. “This ward” is the model's estimate;
      the dashed line is the measured ${fmt("lst_c", w.lst_c)} °C.
      ${greenHidden ? "Green cover has no bar of its own: across Bengaluru it falls almost exactly as built-up rises, so the model counts their joint effect under built-up surface." : ""}</p>`;
}

function renderWard(w) {
  const diff = w.lst_c - city.lst;
  const facts = [
    ["Surface temperature", `${fmt("lst_c", w.lst_c)} °C`],
    ["Population (2011)", w.population.toLocaleString("en-IN")],
    ["Area", `${w.area_km2.toFixed(1)} km²`],
    ["Density", `${fmt("pop_density", w.pop_density)} /km²`],
    ["Green cover (NDVI)", fmt("ndvi", w.ndvi)],
    ["Built-up (NDBI)", w.ndbi.toFixed(2)],
    ["Heat-trapping roofs", pct(w.pct_heat_roof)],
    ["Dilapidated homes", `${(w.pct_dilapidated * 100).toFixed(1)}%`],
  ].map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join("");

  return `<button type="button" class="link" data-view="list">Back to priority wards</button>
    <h2 tabindex="-1">${esc(w.ward_name)}</h2>
    <p class="where">Ward ${w.ward_id}</p>
    <p class="band"><i class="swatch" style="background:${riskColor(w)}"></i>
      ${BANDS[classIndex("risk_score", w[field("risk_score")])]} heat risk, rank ${rankOf(w)} of ${wards.length}</p>
    <p class="lead">${fmt("lst_c", w.lst_c)} °C summer surface temperature,
      ${Math.abs(diff).toFixed(1)} °C ${diff >= 0 ? "above" : "below"} the city average.</p>
    <h3>What sets its temperature</h3>
    ${waterfall(w)}
    <h3>What would help most</h3>
    <ul class="actions">${actions(w).map((a) => `<li><strong>${a.title}</strong><span>${a.detail}</span></li>`).join("")}</ul>
    <h3>Ward figures</h3>
    <dl class="facts">${facts}</dl>
    <p class="note">Rank uses the “${combine}” method chosen on the map.</p>`;
}

// ---------- priority list ----------

function renderList() {
  const sorted = [...wards].sort((a, b) => rankOf(a) - rankOf(b));
  const people = sorted.slice(0, TOP).reduce((s, w) => s + w.population, 0);
  const shown = showAll ? sorted : sorted.slice(0, TOP);
  return `<a class="link" href="wards.html">Full rankings table</a>
    <h2 tabindex="-1">Where to act first</h2>
    <p class="lead">The ${TOP} highest-risk wards are home to ${lakh(people)} people, ${pct(people / city.population)} of the city.</p>
    <p class="note">Ranked by heat, people and fragile housing together (${combine} method).
      Select a ward to see why it is hot and what would help.</p>
    <ol class="ranks">${shown.map((w) => `<li><button type="button" data-ward="${w.ward_id}">
      <span class="rank">${rankOf(w)}</span><i class="swatch" style="background:${riskColor(w)}"></i>
      <span>${esc(w.ward_name)}</span><span class="temp">${fmt("lst_c", w.lst_c)} °C</span></button></li>`).join("")}</ol>
    <button type="button" class="link more" data-more>${showAll ? `Show the top ${TOP} only` : `Show all ${wards.length} wards`}</button>`;
}

// ---------- view switching ----------

function render(focus = true) {
  panel.innerHTML = view === "ward" ? renderWard(byId.get(selected)) : renderList();
  panel.scrollTop = 0;
  if (focus) panel.querySelector("h2").focus({ preventScroll: true });
}

function setView(v) {
  view = v;
  if (v !== "ward") selected = null;
  history.replaceState(null, "", location.pathname); // drop #ward=…
  restyle();
  render();
}

function select(id, zoom = true) {
  if (!byId.has(id)) return;
  selected = id;
  view = "ward";
  history.replaceState(null, "", `#ward=${id}`); // shareable link to this ward
  restyle();
  render();
  const layer = layerById.get(id);
  layer.bringToFront();
  if (zoom) map.fitBounds(layer.getBounds(), { maxZoom: 14, padding: [40, 40], animate: !reduceMotion });
}

panel.addEventListener("click", (e) => {
  const t = e.target.closest("button");
  if (!t) return;
  if (t.dataset.ward) select(Number(t.dataset.ward));
  else if (t.dataset.view) setView(t.dataset.view);
  else if ("more" in t.dataset) { showAll = !showAll; render(false); }
});

// Search: a ward number, "Name (ward N)" from the suggestions, or part of a name.
const q = document.getElementById("q");
function findWard(text) {
  const s = text.trim().toLowerCase();
  const n = Number(s.match(/^(\d+)$/)?.[1] ?? s.match(/\(ward (\d+)\)$/)?.[1]);
  if (byId.has(n)) return n;
  return wards.find((w) => w.ward_name.toLowerCase() === s)?.ward_id
    ?? wards.find((w) => w.ward_name.toLowerCase().includes(s))?.ward_id;
}
function search(e) {
  e?.preventDefault();
  if (!q.value.trim()) return;
  const id = findWard(q.value);
  q.setCustomValidity(id ? "" : `No ward matches “${q.value.trim()}”. Try a name like Jayanagar or a number from 1 to ${wards.length}.`);
  if (id) select(id); else q.reportValidity();
}
document.getElementById("search").addEventListener("submit", search);
q.addEventListener("change", search);
q.addEventListener("input", () => q.setCustomValidity(""));

// ---------- map ----------

const styleFor = (f) => {
  const on = f.properties.ward_id === selected;
  return {
    fillColor: colorFor(current, f.properties[field(current)]),
    fillOpacity: 0.75, color: on ? "#17242d" : "#fff", weight: on ? 4 : 1,
  };
};
function restyle() {
  if (!wardsLayer) return;
  wardsLayer.setStyle(styleFor);
  switcher.combineRow.hidden = current !== "risk_score";
  legend.update();
}

// Layer switch (top right). Layers with no data yet are shown but disabled.
const switcher = L.control({ position: "topright" });
switcher.onAdd = () => {
  const div = L.DomUtil.create("div", "panel-card layers");
  // Collapsible, and closed on phones, so it doesn't cover the map.
  const open = matchMedia("(max-width: 760px)").matches ? "" : "open";
  div.innerHTML = `<details ${open}><summary>Show on map</summary>` + Object.entries(LAYERS).map(([key, l]) => {
    const off = !breaks[key];
    return `<label class="${off ? "off" : ""}" title="${off ? "Not computed yet" : ""}">
      <input type="radio" name="layer" value="${key}" ${off ? "disabled" : ""} ${key === current ? "checked" : ""}>
      ${l.label}</label>`;
  }).join("") + "</details>";
  switcher.combineRow = L.DomUtil.create("fieldset", "combine", div.querySelector("details"));
  switcher.combineRow.innerHTML = `<legend>Combine factors</legend>
    <label title="A ward must be bad on heat, people and fragility to rank high">
      <input type="radio" name="combine" value="multiply" ${combine === "multiply" ? "checked" : ""}> Multiply</label>
    <label title="One very bad factor can push a ward up on its own">
      <input type="radio" name="combine" value="add" ${combine === "add" ? "checked" : ""}> Add</label>`;
  div.addEventListener("change", (e) => {
    if (e.target.name === "combine") {
      setCombine(e.target.value);
      restyle();
      render(false); // ranks change, so the list and card change too
    } else {
      current = e.target.value;
      restyle();
    }
  });
  L.DomEvent.disableClickPropagation(div);
  return div;
};

// Legend (bottom right): the class ranges for the current layer.
const legend = L.control({ position: "bottomright" });
legend.onAdd = () => (legend.div = L.DomUtil.create("div", "panel-card legend"));
legend.update = () => {
  const l = LAYERS[current], b = breaks[field(current)];
  const edges = [null, ...b, null];
  const unit = current === "risk_score" ? combine : l.unit;
  legend.div.innerHTML = `<h2>${l.label} <small>(${unit})</small></h2>` + l.colors.map((c, i) => {
    const lo = edges[i], hi = edges[i + 1];
    // Risk scores are hard to read as numbers, so the risk legend uses the bands from the ward cards.
    const text = current === "risk_score" ? BANDS[i]
      : lo == null ? `≤ ${fmt(current, hi)}` : hi == null ? `> ${fmt(current, lo)}` : `${fmt(current, lo)} – ${fmt(current, hi)}`;
    return `<div class="row"><i style="background:${c}"></i>${text}</div>`;
  }).join("") + `<div class="row"><i style="background:${NO_DATA}"></i>no data</div>`;
};

const wardInHash = () => Number(location.hash.match(/ward=(\d+)/)?.[1]);
window.addEventListener("hashchange", () => wardInHash() && select(wardInHash()));

loadWards().then((geojson) => {
  current = Object.keys(LAYERS).find((k) => breaks[k]);
  document.getElementById("ward-names").innerHTML = [...wards].sort((a, b) => a.ward_name.localeCompare(b.ward_name))
    .map((w) => `<option value="${esc(w.ward_name)} (ward ${w.ward_id})">`).join("");

  wardsLayer = L.geoJSON(geojson, {
    style: styleFor,
    onEachFeature: (f, layer) => {
      layerById.set(f.properties.ward_id, layer);
      layer.bindTooltip(f.properties.ward_name, { sticky: true });
      layer.on({
        mouseover: () => layer.setStyle({ weight: 3, color: "#17242d" }),
        mouseout: () => wardsLayer.resetStyle(layer),
        click: () => select(f.properties.ward_id, false),
      });
    },
  }).addTo(map);
  map.fitBounds(wardsLayer.getBounds());

  switcher.addTo(map);
  legend.addTo(map);
  restyle();
  if (byId.has(wardInHash())) select(wardInHash());
  else render(false);
}).catch((err) => {
  console.error(err);
  loadFailed(panel);
});
