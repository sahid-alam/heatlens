// Heat map page: the ward choropleth, the priority list and each ward's card.
// Open a ward directly with map.html#ward=<number>. Shared helpers live in common.js.

const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
let layerById = new Map();
let current, wardsLayer, selected = null, view = "list", showAll = false;
let map, geojson, mode = "2d"; // map = the Leaflet map, created the first time 2D is shown

const panel = document.getElementById("panel");
const stage = document.getElementById("stage");
const box2d = document.getElementById("map"), box3d = document.getElementById("map3d");

// ---------- ward card ----------

// Plain-language help behind each ⓘ button (shown by the info tip further down).
const INFO = {
  lst: "Surface temperature: how hot roofs, roads and ground get on a clear summer afternoon, measured from space by Landsat (March–May, 2021–2026). It runs hotter than the air temperature in the news.",
  risk: () => combine === "add"
    ? "Heat risk here is the average of three parts, each scored 0–100 against the other wards: heat, people exposed, and fragile homes. One very bad part can push a ward up on its own."
    : "Heat risk follows the IPCC idea: risk = heat × people exposed × fragile homes. Each part is scored 0–100 against the other wards, so a ward must be bad on all three to rank high.",
  green: "Across Bengaluru, green cover falls almost exactly as built-up area rises, so the model cannot separate their effects. It counts both under built-up surface: more trees here would show up as less heat from built-up surface.",
  shap: "Our AI model learned how built-up area, green cover and crowding change temperature across all 198 wards. SHAP then splits each ward's temperature into how much each factor adds or removes, starting from the city average.",
  ndbi: "Built-up surface (NDBI, from Sentinel-2): how much of the ward is roofs, roads and paving. Hard surfaces soak up sun and give it back as heat.",
  ndvi: "Green cover (NDVI, from Sentinel-2): how much living vegetation the satellite sees, from 0 (none) to 1 (dense). Trees cool by shade and evaporation.",
  pop_density: "People per km², from Census 2011. More people in the heat means more people at risk on a hot day.",
  pct_heat_roof: "Homes with metal, asbestos, plastic or thatch roofs (Census 2011). These make rooms hot inside.",
  pct_dilapidated: "Homes the Census rated dilapidated. Their residents have the least protection from heat.",
};
const info = (key, label) =>
  `<button type="button" class="info" data-info="${key}" aria-label="What is ${esc(label)}?"><svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6.5"/><path d="M8 7v4.5M8 4.6v.1"/></svg></button>`;

// Diverging bars from the city-average line: each driver (SHAP) pushes the ward hotter (right, red)
// or cooler (left, blue). Their sum is the model's estimate; the dashed line is what the satellite measured.
function waterfall(w) {
  const total = Object.keys(DRIVERS).reduce((s, k) => s + (w[k] ?? 0), 0);
  const base = w.lst_pred - total, measured = w.lst_c - base;
  const rows = Object.entries(DRIVERS)
    .filter(([k]) => w[k] != null && Math.abs(w[k]) >= 0.05)
    .map(([k, label]) => ({ label, v: w[k] }));
  // Same scale both ways, in half degrees, so left and right bars compare fairly.
  const span = Math.max(1, Math.ceil(2 * Math.max(Math.abs(total), Math.abs(measured), ...rows.map((r) => Math.abs(r.v)))) / 2);
  const at = (v) => 50 + (v / span) * 50;
  const bar = (v, cls) => `<span class="dbar ${cls} ${v < 0 ? "neg" : ""}" style="left:${Math.min(50, at(v))}%;width:${Math.abs(at(v) - 50)}%"></span>`;
  const deg = (v) => `${signed(v)} °C`;
  const row = (label, v, cls, tip, i) => `<li data-tip="${esc(tip)}" style="--i:${i}"><span class="dlabel">${label}</span>
      <span class="dtrack" aria-hidden="true">${bar(v, cls)}</span><span class="dval">${deg(v)}</span></li>`;

  const big = [...rows].sort((a, b) => Math.abs(b.v) - Math.abs(a.v))[0];
  const lead = big
    ? `An average ward is <strong>${base.toFixed(1)} °C</strong>. Here, <strong class="${big.v > 0 ? "hot" : "cool"}">${big.label.toLowerCase()} ${big.v > 0 ? "adds" : "takes off"} ${Math.abs(big.v).toFixed(1)} °C</strong>${rows.length > 1 ? ", the biggest single effect" : ""}.`
    : `This ward sits close to the city average of <strong>${base.toFixed(1)} °C</strong>; no factor moves it much.`;
  const greenHidden = !rows.some((r) => r.label === "Green cover");
  return `<p class="lead2">${lead}</p>
    <div class="dhead" aria-hidden="true"><span>${deg(-span)}<br>cooler</span><span>City average<br><strong>${base.toFixed(1)} °C</strong></span><span>${deg(span)}<br>hotter</span></div>
    <ul class="diverge">
      ${rows.map((r, i) => row(r.label, r.v, r.v > 0 ? "up" : "down",
        `${r.label} ${r.v > 0 ? "adds" : "takes off"} ${Math.abs(r.v).toFixed(2)} °C compared with an average ward.`, i)).join("")}
      ${greenHidden ? `<li class="dnote"><span class="dlabel">Green cover ${info("green", "why green cover has no bar")}</span><span class="dval">in built-up</span></li>` : ""}
      <li class="dsum" style="--i:${rows.length + 1}" data-tip="${esc(`The model's estimate: ${base.toFixed(1)} ${signed(total)} = ${w.lst_pred.toFixed(1)} °C. The satellite measured ${fmt("lst_c", w.lst_c)} °C (dashed line).`)}">
        <span class="dlabel">All together</span>
        <span class="dtrack" aria-hidden="true">${bar(total, "total")}<i class="measured" style="left:${at(measured)}%"></i></span>
        <span class="dval">${deg(total)}</span></li>
    </ul>
    <p class="dresult"><strong>${base.toFixed(1)} ${signed(total)} = ${w.lst_pred.toFixed(1)} °C</strong>, the model's estimate.
      <span class="mkey" aria-hidden="true"></span> The satellite measured <strong>${fmt("lst_c", w.lst_c)} °C</strong>,
      ${Math.abs(w.lst_pred - w.lst_c).toFixed(1)} °C away.</p>`;
}

// Where the ward sits among all wards, for one indicator. pos = share of wards it is worse than.
function compare(w) {
  const rows = [
    { key: "ndbi", label: "Built-up surface", value: w.ndbi.toFixed(2), pos: above("ndbi", w.ndbi), worse: "More built-up than", better: "Less built-up than" },
    { key: "ndvi", label: "Green cover", value: fmt("ndvi", w.ndvi), pos: 100 - above("ndvi", w.ndvi), worse: "Less green than", better: "Greener than" },
    { key: "pop_density", label: "Crowding", value: `${fmt("pop_density", w.pop_density)} /km²`, pos: above("pop_density", w.pop_density), worse: "More crowded than", better: "Less crowded than" },
    { key: "pct_heat_roof", label: "Heat-trapping roofs", value: pct(w.pct_heat_roof), pos: above("pct_heat_roof", w.pct_heat_roof), worse: "More of them than", better: "Fewer of them than" },
    { key: "pct_dilapidated", label: "Dilapidated homes", value: `${(w.pct_dilapidated * 100).toFixed(1)}%`, pos: above("pct_dilapidated", w.pct_dilapidated), worse: "More of them than", better: "Fewer of them than" },
  ];
  return `<ul class="compare">${rows.map((r, i) => `<li style="--i:${i}">
      <span class="clabel">${r.label}${info(r.key, r.label)}</span><strong class="cval">${r.value}</strong>
      <span class="strip" aria-hidden="true"><i class="mid"></i><i class="dot" style="left:${Math.max(2, Math.min(98, r.pos))}%"></i></span>
      <span class="cverdict">${r.pos >= 50 ? `${r.worse} ${r.pos}%` : `${r.better} ${100 - r.pos}%`} of wards</span></li>`).join("")}</ul>
    <p class="note">Grey tick: the middle ward. Dot further right is worse for heat.</p>`;
}

const TABS = [["overview", "Overview"], ["why", "Why it's hot"], ["help", "What helps"], ["figures", "Figures"]];
let tab = "overview"; // kept when you move to another ward, so wards are easy to compare

function renderWard(w) {
  const diff = w.lst_c - city.lst;
  const ci = classIndex("risk_score", w[field("risk_score")]);
  const temps = wards.map((x) => x.lst_c).filter((v) => v != null);
  const tMin = Math.min(...temps), tMax = Math.max(...temps);
  const at = (v) => `${((v - tMin) / (tMax - tMin)) * 100}%`;
  const hotter = above("lst_c", w.lst_c);
  const parts = [["Heat", w.hazard], ["People exposed", w.exposure], ["Fragile homes", w.vulnerability]];
  const facts = [
    ["Population (2011)", w.population.toLocaleString("en-IN")],
    ["Area", `${w.area_km2.toFixed(1)} km²`],
    ["Green cover (NDVI)", fmt("ndvi", w.ndvi)],
    ["Built-up (NDBI)", w.ndbi.toFixed(2)],
  ].map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join("");
  const panelFor = (id, html) => `<div class="tabpanel" role="tabpanel" id="tp-${id}" aria-labelledby="tb-${id}" ${tab === id ? "" : "hidden"}>${html}</div>`;

  return `<div class="wardhead">
      <button type="button" class="link" data-view="list">← All wards</button>
      <p class="where">Ward ${w.ward_id} · Rank ${rankOf(w)} of ${wards.length}</p>
      <h2 tabindex="-1">${esc(w.ward_name)}</h2>
      <p class="riskpill" style="background:${riskColor(w)};color:${ci >= 3 ? "#fff" : "#1a1512"}">${BANDS[ci] ?? "No data"} heat risk</p>
    </div>
    <div class="tabs" role="tablist" aria-label="Ward details">${TABS.map(([id, label]) =>
      `<button type="button" role="tab" id="tb-${id}" aria-controls="tp-${id}" aria-selected="${tab === id}" tabindex="${tab === id ? 0 : -1}" data-tab="${id}">${label}</button>`).join("")}</div>
    ${panelFor("overview", `
      <div class="bigtemp"><span class="deg" style="color:${diff >= 0 ? "var(--heat)" : "var(--cool)"}">${fmt("lst_c", w.lst_c)}°</span>
        <span>Summer surface temperature ${info("lst", "surface temperature")}<br>
          <strong>${Math.abs(diff).toFixed(1)} °C ${diff >= 0 ? "hotter" : "cooler"}</strong> than the city average</span></div>
      <div class="ruler" aria-hidden="true"><i class="avg" style="left:${at(city.lst)}"></i><i class="me" style="left:${at(w.lst_c)}"></i></div>
      <div class="rulerlabels" aria-hidden="true"><span>${tMin.toFixed(1)} °C<br>coolest</span><span style="left:${at(city.lst)}">${city.lst.toFixed(1)} °C<br>average</span><span>${tMax.toFixed(1)} °C<br>hottest</span></div>
      <p>${hotter >= 50 ? `Hotter than <strong>${hotter}%</strong>` : `Cooler than <strong>${100 - hotter}%</strong>`} of Bengaluru's ${wards.length} wards.</p>
      <h3>Why the risk is ${(BANDS[ci] ?? "").toLowerCase()} ${info("risk", "the heat risk score")}</h3>
      <ul class="parts">${parts.map(([label, v], i) => `<li style="--i:${i}"><span>${label}</span>
        <span class="pbar" aria-hidden="true"><i style="width:${Math.round(v * 100)}%"></i></span><strong>${Math.round(v * 100)}</strong></li>`).join("")}</ul>
      <p class="note">Scores out of 100 against the other wards. Rank uses the “${combine}” method.</p>`)}
    ${panelFor("why", `<h3 class="first">${w.lst_pred >= city.lst ? "Where the extra heat comes from" : "Why it is cooler than average"} ${info("shap", "how the heat is split")}</h3>${waterfall(w)}`)}
    ${panelFor("help", `<ul class="actions">${actions(w).map((a) => `<li><strong>${a.title}</strong><span>${a.detail}</span></li>`).join("")}</ul>`)}
    ${panelFor("figures", `<h3 class="first">Compared with the other wards</h3>${compare(w)}<h3>Ward figures</h3><dl class="facts2">${facts}</dl>`)}`;
}

// Switch tabs in place: no re-render, so scroll and focus stay put.
function showTab(id, focus) {
  tab = id;
  for (const b of panel.querySelectorAll("[role=tab]")) {
    const on = b.dataset.tab === id;
    b.setAttribute("aria-selected", String(on));
    b.tabIndex = on ? 0 : -1;
    if (on && focus) b.focus();
  }
  for (const p of panel.querySelectorAll(".tabpanel")) p.hidden = p.id !== `tp-${id}`;
}
panel.addEventListener("keydown", (e) => {
  const t = e.target.closest("[role=tab]");
  if (!t || !["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) return;
  e.preventDefault();
  const ids = TABS.map(([id]) => id), i = ids.indexOf(t.dataset.tab);
  const next = e.key === "Home" ? 0 : e.key === "End" ? ids.length - 1 : (i + (e.key === "ArrowRight" ? 1 : -1) + ids.length) % ids.length;
  showTab(ids[next], true);
});

// One floating tip for every ⓘ: outside the scrolling card so it is never cut off. Hover, focus or tap.
const tipBox = Object.assign(document.createElement("div"), { className: "infotip", role: "tooltip", id: "infotip", hidden: true });
document.body.appendChild(tipBox);
let tipFor = null;
function showTip(btn) {
  const text = btn.dataset.tip ?? INFO[btn.dataset.info];
  tipBox.textContent = typeof text === "function" ? text() : text;
  tipBox.hidden = false;
  tipFor = btn;
  btn.setAttribute("aria-describedby", "infotip");
  const r = btn.getBoundingClientRect(), t = tipBox.getBoundingClientRect();
  const left = Math.max(8, Math.min(innerWidth - t.width - 8, r.left + r.width / 2 - t.width / 2));
  const top = r.top - t.height - 8 > 8 ? r.top - t.height - 8 : r.bottom + 8;
  Object.assign(tipBox.style, { left: `${left}px`, top: `${top}px` });
}
function hideTip() {
  tipFor?.removeAttribute("aria-describedby");
  tipBox.hidden = true; tipFor = null;
}
document.addEventListener("pointerover", (e) => { const b = e.target.closest?.(".info, [data-tip]"); if (b) showTip(b); });
document.addEventListener("pointerout", (e) => {
  const b = e.target.closest?.(".info, [data-tip]");
  if (b && e.pointerType === "mouse" && !b.contains(e.relatedTarget)) hideTip();
});
document.addEventListener("focusin", (e) => { const b = e.target.closest?.(".info"); b ? showTip(b) : hideTip(); });
document.addEventListener("click", (e) => { const b = e.target.closest?.(".info"); if (b) showTip(b); else hideTip(); });
document.addEventListener("keydown", (e) => { if (e.key === "Escape") hideTip(); });
panel.addEventListener("scroll", hideTip, { passive: true });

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
  syncPicker();
  restyle();
  render();
}

function select(id, zoom = true) {
  if (!byId.has(id)) return;
  selected = id;
  view = "ward";
  history.replaceState(null, "", `#ward=${id}`); // shareable link to this ward
  setFolded(false);
  syncPicker();
  restyle();
  render();
  if (mode === "3d") Map3D.flyTo(id);
  else {
    const layer = layerById.get(id);
    layer.bringToFront();
    if (zoom) map.fitBounds(layer.getBounds(), { maxZoom: 14, ...pad2d(), animate: !reduceMotion });
  }
}

panel.addEventListener("click", (e) => {
  const t = e.target.closest("button");
  if (!t) return;
  if (t.dataset.ward) select(Number(t.dataset.ward));
  else if (t.dataset.tab) showTab(t.dataset.tab);
  else if (t.dataset.view) setView(t.dataset.view);
  else if ("more" in t.dataset) { showAll = !showAll; render(false); }
});

// Search: one searchable list of every ward (Tom Select), hottest-risk first until you type.
let picker = null;
function wardOptions() {
  return wards.map((w) => ({ id: w.ward_id, name: w.ward_name, num: String(w.ward_id), rank: rankOf(w) }));
}
function buildPicker() {
  if (typeof TomSelect === "undefined") return; // CDN blocked: the list button still lets you pick a ward
  picker = new TomSelect("#q", {
    options: wardOptions(), valueField: "id", labelField: "name", searchField: ["name", "num"],
    sortField: [{ field: "$score", direction: "desc" }, { field: "rank" }], maxOptions: null, maxItems: 1,
    // An exact ward number goes to the top ("90" is Halsoor, before ward 190).
    score(query) {
      const base = this.sifter.getScoreFunction(query, this.getSearchOptions()), q = query.trim();
      return (item) => (item.num === q ? 2 : base(item));
    },
    placeholder: "Search a ward by name or number", dropdownParent: "body", openOnFocus: true,
    render: {
      option: (o, e) => { const w = byId.get(o.id); return `<div class="wopt"><i class="swatch" style="background:${riskColor(w)}"></i>
        <span class="n">${e(o.name)}</span><span class="m">#${rankOf(w)} · ${fmt("lst_c", w.lst_c)} °C</span><span class="m2">Ward ${o.id}</span></div>`; },
      item: (o, e) => `<div>${e(o.name)}</div>`,
      no_results: (d, e) => `<div class="no-results">No ward matches “${e(d.input)}”. Try a name like Jayanagar or a number from 1 to ${wards.length}.</div>`,
    },
    onChange: (v) => { if (v) select(Number(v)); },
    // Start each search from an empty box; leaving without a pick puts the open ward back.
    onFocus: () => picker.clear(true),
    onBlur: () => syncPicker(),
  });
}
function syncPicker() {
  if (!picker) return;
  if (selected) picker.setValue(selected, true); else picker.clear(true);
}

// The card can fold away to show more map, and the list button always brings the ward list back.
const side = document.getElementById("side"), foldBtn = document.getElementById("fold");
function setFolded(f) {
  side.classList.toggle("folded", f);
  foldBtn.setAttribute("aria-expanded", String(!f));
  foldBtn.setAttribute("aria-label", f ? "Show ward details" : "Hide ward details");
  foldBtn.title = foldBtn.getAttribute("aria-label");
  hideTip();
}
foldBtn.addEventListener("click", () => setFolded(!side.classList.contains("folded")));
document.getElementById("browse").addEventListener("click", () => { setFolded(false); setView("list"); });

// How much of the map's left edge the floating card covers, so wards are centred in the open part.
const cardInset = () => (matchMedia("(min-width: 761px)").matches ? side.getBoundingClientRect().right - stage.getBoundingClientRect().left : 0);

// ---------- map: shared controls, 2D (Leaflet) and 3D (MapLibre) ----------

const styleFor = (f) => {
  const on = f.properties.ward_id === selected;
  return {
    fillColor: colorFor(current, f.properties[field(current)]),
    fillOpacity: 0.75, color: on ? "#17242d" : "#fff", weight: on ? 4 : 1,
  };
};

// Everything the 3D view needs to know after a change.
function restyle() {
  wardsLayer?.setStyle(styleFor);
  if (mode === "3d" && Map3D.ready) Map3D.set({ layer: current, selected });
  ui.combine.hidden = current !== "risk_score";
  ui.reset.hidden = ui.closeup.hidden = ui.hint.hidden = mode !== "3d";
  for (const b of ui.modes) b.setAttribute("aria-pressed", String(b.dataset.mode === mode));
  updateLegend();
}

// One control card for both views (top right): 2D/3D, colour layer, combine method.
const ui = {};
function buildControls() {
  const div = document.createElement("div");
  div.className = "panel-card layers mapctl";
  const open = matchMedia("(max-width: 760px)").matches ? "" : "open";
  div.innerHTML = `<div class="seg" role="group" aria-label="Map view">
      <button type="button" data-mode="2d">2D map</button><button type="button" data-mode="3d">3D view</button></div>
    <details ${open}><summary>Show on map</summary>
      <fieldset class="colour"><legend>Colour shows</legend>${Object.entries(LAYERS).map(([key, l]) => {
        const off = !breaks[key];
        return `<label class="${off ? "off" : ""}" title="${off ? "Not computed yet" : ""}">
          <input type="radio" name="layer" value="${key}" ${off ? "disabled" : ""}> ${l.label}</label>`;
      }).join("")}</fieldset>
      <fieldset class="combine"><legend>Combine factors</legend>
        <label title="A ward must be bad on heat, people and fragility to rank high"><input type="radio" name="combine" value="multiply"> Multiply</label>
        <label title="The average of the three parts: one very bad factor can push a ward up on its own"><input type="radio" name="combine" value="add"> Add</label>
      </fieldset>
      <button type="button" class="resetview">Reset view</button>
      <button type="button" class="closeup">Zoom to buildings</button>
      <p class="hint">Drag to pan. Right-drag, or Ctrl and drag, to rotate and tilt. Zoom in on a ward to see its buildings, coloured by the ward.</p>
    </details>`;
  stage.appendChild(div);
  Object.assign(ui, {
    card: div, modes: [...div.querySelectorAll("[data-mode]")], 
    colour: div.querySelector(".colour"), combine: div.querySelector(".combine"), reset: div.querySelector(".resetview"), closeup: div.querySelector(".closeup"), hint: div.querySelector(".hint"),
  });
  const sync = () => {
    for (const r of div.querySelectorAll('[name="layer"]')) r.checked = r.value === current;
    for (const r of div.querySelectorAll('[name="combine"]')) r.checked = r.value === combine;
  };
  sync();
  div.addEventListener("change", (e) => {
    if (e.target.name === "combine") {
      setCombine(e.target.value);
      restyle();
      render(false); // ranks change, so the list, card and search order change too
      if (picker) { picker.clearOptions(); picker.addOptions(wardOptions()); syncPicker(); }
    } else if (e.target.name === "layer") {
      current = e.target.value;
      restyle();
    }
  });
  div.addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (b?.dataset.mode) setMode(b.dataset.mode);
    else if (b === ui.reset) Map3D.reset();
    else if (b === ui.closeup) Map3D.closeUp(selected);
  });
  for (const ev of ["mousedown", "dblclick", "wheel", "touchstart"]) div.addEventListener(ev, (e) => e.stopPropagation());
  ui.sync = sync;
}

// Legend (bottom left): colour classes, and in 3D what the buildings show.
function updateLegend() {
  const el = ui.legend;
  const l = LAYERS[current], b = breaks[field(current)];
  const edges = [null, ...b, null];
  const unit = current === "risk_score" ? combine : l.unit;
  const title = `${l.label} <small>(${unit})</small>`;
  const rows = l.colors.map((c, i) => {
    const lo = edges[i], hi = edges[i + 1];
    // Risk scores are hard to read as numbers, so the risk legend uses the bands from the ward cards.
    const text = current === "risk_score" ? BANDS[i]
      : lo == null ? `≤ ${fmt(current, hi)}` : hi == null ? `> ${fmt(current, lo)}` : `${fmt(current, lo)} – ${fmt(current, hi)}`;
    return `<div class="row"><i style="background:${c}"></i>${text}</div>`;
  }).join("") + `<div class="row"><i style="background:${NO_DATA}"></i>no data</div>`;
  const caption = mode === "3d"
    ? `Colour is a ward value: every building takes its ward's colour. Building heights are as mapped in OpenStreetMap (where recorded), not exaggerated. Zoom in to see them.`
    : "";
  // Collapsible, and closed on phones, so it doesn't cover the map.
  const wasOpen = el.querySelector("details")?.open ?? !matchMedia("(max-width: 760px)").matches;
  el.innerHTML = `<details ${wasOpen ? "open" : ""}><summary>${title}</summary>${rows}${caption ? `<p class="cap">${caption}</p>` : ""}</details>`;
}

function tipText(id) {
  const w = byId.get(id);
  const k = current, v = w[field(k)];
  const val = k === "risk_score" ? `${BANDS[classIndex(k, v)]} (${fmt(k, v)})` : `${fmt(k, v)} ${LAYERS[k].unit.replace("index", "").replace("score 0–1", "").trim()}`;
  return `${w.ward_name}: ${LAYERS[k].label.toLowerCase()} ${val.trim()}`;
}

// ---------- 2D ----------

const pad2d = () => ({ paddingTopLeft: [cardInset() + 30, 30], paddingBottomRight: [30, 30] });

function init2D() {
  if (map || typeof L === "undefined") return !!map;
  map = L.map("map", { zoomSnap: 0.5, zoomControl: false }).setView([12.97, 77.59], 11);
  L.control.zoom({ position: "bottomright" }).addTo(map); // the ward card covers the top left
  L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 18,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
  }).addTo(map);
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
  map.fitBounds(wardsLayer.getBounds(), { ...pad2d(), animate: false }); // animated, it would finish after (and undo) a ward zoom
  return true;
}

// ---------- 2D / 3D switch ----------

async function setMode(m, first = false) {
  if (m === "3d" && !Map3D.available()) {
    ui.note.textContent = "The 3D view needs WebGL, which this browser does not offer. Showing the 2D map.";
    m = "2d";
  } else if (m === "3d" && !Map3D.ready) {
    box3d.hidden = false; box2d.hidden = true;
    try {
      await Map3D.init(box3d, geojson, { onSelect: (id) => select(id), tipText, inset: cardInset });
    } catch (err) {
      console.error(err);
      ui.note.textContent = "The 3D view could not start. Showing the 2D map.";
      m = "2d";
    }
  }
  if (m === "2d" && !init2D()) {
    ui.note.textContent = "The map libraries did not load. Ward data is still available in the list.";
    return;
  }
  mode = m;
  save("view", m);
  box2d.hidden = m !== "2d";
  box3d.hidden = m !== "3d";
  stage.dataset.mode = m;
  restyle();
  if (m === "2d") {
    map.invalidateSize();
    const layer = layerById.get(selected);
    if (layer) map.fitBounds(layer.getBounds(), { maxZoom: 14, ...pad2d(), animate: false });
    else map.fitBounds(wardsLayer.getBounds(), pad2d());
  } else {
    Map3D.resize();
    if (byId.has(selected)) Map3D.flyTo(selected);
    else if (first) Map3D.intro();
    else Map3D.reset();
  }
}

// ---------- start ----------

const wardInHash = () => Number(location.hash.match(/ward=(\d+)/)?.[1]);
window.addEventListener("hashchange", () => wardInHash() && select(wardInHash()));

loadWards().then(async (gj) => {
  geojson = gj;
  current = Object.keys(LAYERS).find((k) => breaks[k]);
  buildPicker();

  if (breaks.lst_c) current = "lst_c"; // buildings coloured by surface temperature to start with
  buildControls();
  ui.legend = Object.assign(document.createElement("div"), { className: "panel-card legend" });
  ui.note = Object.assign(document.createElement("p"), { className: "mapnote", role: "status" });
  stage.append(ui.legend, ui.note);

  const hashId = wardInHash();
  if (byId.has(hashId)) { selected = hashId; view = "ward"; }
  syncPicker();
  render(false);
  await setMode(saved("view") === "2d" ? "2d" : "3d", true);
}).catch((err) => {
  console.error(err);
  loadFailed(panel);
});
