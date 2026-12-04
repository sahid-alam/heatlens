// Shared by every page: ward data, colour classes, number formats, ward advice, text size.
// Data comes from /api/wards (wards.csv joined to the ward boundaries).

const LAYERS = {
  risk_score:   { label: "Heat risk",             unit: "score 0–1",  digits: 2, colors: ["#ffffb2", "#fecc5c", "#fd8d3c", "#f03b20", "#bd0026"] },
  lst_c:        { label: "Surface temperature",   unit: "°C",         digits: 1, colors: ["#ffffb2", "#fecc5c", "#fd8d3c", "#f03b20", "#bd0026"] },
  ndvi:         { label: "Green cover (NDVI)",    unit: "index",      digits: 2, colors: ["#edf8e9", "#bae4b3", "#74c476", "#31a354", "#006d2c"] },
  pop_density:  { label: "Population density",    unit: "people/km²", digits: 0, colors: ["#f2f0f7", "#cbc9e2", "#9e9ac8", "#756bb1", "#54278f"] },
  housing_vuln: { label: "Housing vulnerability", unit: "score 0–1",  digits: 2, colors: ["#feedde", "#fdbe85", "#fd8d3c", "#e6550d", "#a63603"] },
};
const NO_DATA = "#d0d7de";
const BANDS = ["Very low", "Low", "Medium", "High", "Very high"]; // the 5 colour classes
const TOP = 20;
// SHAP columns written by model.py, in plain words.
const DRIVERS = { shap_ndbi: "Built-up surface", shap_ndvi: "Green cover", shap_pop_density: "Population density" };

// Heat risk can be combined two ways (build_index.py writes both). The choice follows you across pages.
const saved = (k) => { try { return localStorage.getItem(`heatlens.${k}`); } catch { return null; } };
const save = (k, v) => { try { localStorage.setItem(`heatlens.${k}`, v); } catch { /* private mode */ } };
let combine = saved("combine") === "add" ? "add" : "multiply";
function setCombine(v) { combine = v; save("combine", v); }
const field = (key) => (key === "risk_score" && combine === "add" ? "risk_score_add" : key);
const rankOf = (w) => (combine === "add" ? w.risk_rank_add : w.risk_rank);

let wards = [], byId = new Map(), breaks = {}, city = {};

async function loadWards() {
  const r = await fetch("/api/wards");
  if (!r.ok) throw new Error(`/api/wards answered ${r.status}`);
  const geojson = await r.json();
  wards = geojson.features.map((f) => f.properties);
  byId = new Map(wards.map((w) => [w.ward_id, w]));
  for (const key of [...Object.keys(LAYERS), "risk_score_add"]) breaks[key] = quantileBreaks(wards.map((w) => w[key]));
  const sum = (k) => wards.reduce((s, w) => s + (w[k] ?? 0), 0);
  const q80 = (k) => wards.map((w) => w[k]).sort((a, b) => a - b)[Math.floor(0.8 * (wards.length - 1))];
  city = {
    population: sum("population"), lst: sum("lst_c") / wards.length,
    roof: median("pct_heat_roof"), roofHigh: q80("pct_heat_roof"),
    dilap: median("pct_dilapidated"), dilapHigh: q80("pct_dilapidated"),
  };
  return geojson;
}

// 5 quantile classes: each colour covers about the same number of wards.
function quantileBreaks(values) {
  const v = values.filter((x) => x != null).sort((a, b) => a - b);
  if (!v.length) return null;
  return [0.2, 0.4, 0.6, 0.8].map((q) => v[Math.floor(q * (v.length - 1))]);
}
function classIndex(key, value) {
  const b = breaks[field(key)];
  if (value == null || !b) return -1;
  const i = b.findIndex((x) => value <= x);
  return i === -1 ? 4 : i;
}
const colorFor = (key, value) => (classIndex(key, value) < 0 ? NO_DATA : LAYERS[key].colors[classIndex(key, value)]);
const riskColor = (w) => colorFor("risk_score", w[field("risk_score")]);
const bandOf = (w) => BANDS[classIndex("risk_score", w[field("risk_score")])] ?? "No data";

const fmt = (key, v) => (v == null ? "no data" : Number(v).toLocaleString("en-IN", {
  maximumFractionDigits: LAYERS[key]?.digits ?? 2, minimumFractionDigits: LAYERS[key]?.digits ?? 0,
}));
const pct = (v) => `${Math.round(v * 100)}%`;
const lakh = (n) => (n >= 1e5 ? `${(n / 1e5).toFixed(1)} lakh` : n.toLocaleString("en-IN"));
const signed = (v) => {
  const r = Math.round(v * 10) / 10; // never show "-0.0"
  return r === 0 ? "0.0" : `${r > 0 ? "+" : "−"}${Math.abs(r).toFixed(1)}`;
};
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
function median(key) {
  const v = wards.map((w) => w[key]).filter((x) => x != null).sort((a, b) => a - b);
  return v[Math.floor(v.length / 2)];
}
// Share of wards with a value below v, as a whole percent.
const above = (key, v) => Math.round((100 * wards.filter((w) => w[key] != null && w[key] < v).length) / wards.length);

// What would help a ward, from its own indicators against the rest of the city.
// Sorted so the most extreme concern comes first; that one is the ward's "main concern".
function actions(w) {
  const out = [];
  const builtUp = above("ndbi", w.ndbi);
  if (builtUp >= 60) out.push({ score: builtUp, short: "Hard, built-up surfaces", title: "Cool the hard surfaces",
    detail: `Shade streets and bus stops, swap paving for trees or permeable ground, use cool coatings on large roofs. Built-up surface here is higher than in ${builtUp}% of wards.` });
  const lessGreen = 100 - above("ndvi", w.ndvi);
  if (lessGreen >= 60) out.push({ score: lessGreen, short: "Little green cover", title: "Plant trees and protect green space",
    detail: `Green cover is lower than in ${lessGreen}% of wards. Street trees and small parks put shade where people walk and wait.` });
  if (w.pct_heat_roof >= city.roofHigh) out.push({ score: above("pct_heat_roof", w.pct_heat_roof), short: "Heat-trapping roofs", title: "Start a cool-roof programme",
    detail: `${pct(w.pct_heat_roof)} of homes have metal, asbestos, plastic or thatch roofs (city median ${pct(city.roof)}). These trap heat indoors.` });
  if (w.pct_dilapidated >= city.dilapHigh) out.push({ score: above("pct_dilapidated", w.pct_dilapidated), short: "Fragile housing", title: "Check fragile housing",
    detail: `${(w.pct_dilapidated * 100).toFixed(1)}% of homes are dilapidated (city median ${(city.dilap * 100).toFixed(1)}%). Their residents have the least protection from heat.` });
  const crowded = above("pop_density", w.pop_density);
  if (crowded >= 60) out.push({ score: crowded, short: "Crowding", title: "Get ready for heat waves",
    detail: `${fmt("pop_density", w.pop_density)} people per km², more than in ${crowded}% of wards. Plan cooling centres, drinking-water points and checks on elderly residents for heat alerts.` });
  if (!out.length) out.push({ score: 0, short: "None stands out", title: "Keep what works",
    detail: "No indicator stands out against the rest of the city. Protect existing trees and lakes, and check again after next summer." });
  return out.sort((a, b) => b.score - a.score);
}

// One table row, shared by the home page and the rankings page.
function wardRow(w) {
  return `<tr>
    <td class="num rank">${rankOf(w)}</td>
    <th scope="row"><span class="wname">${esc(w.ward_name)}</span><span class="wno">Ward ${w.ward_id}</span></th>
    <td><span class="pill"><i class="swatch" style="background:${riskColor(w)}"></i>${bandOf(w)}</span></td>
    <td class="num">${fmt("lst_c", w.lst_c)} °C</td>
    <td class="num">${w.population.toLocaleString("en-IN")}</td>
    <td>${actions(w)[0].short}</td>
    <td><a href="map.html#ward=${w.ward_id}" aria-label="View ${esc(w.ward_name)} on the map">View on map</a></td>
  </tr>`;
}

// Text size buttons in the top strip (A−, A, A+), kept between visits.
const SIZES = ["90%", "100%", "115%"]; // A−, A, A+
function setTextSize(i) {
  i = Math.max(0, Math.min(SIZES.length - 1, i));
  document.documentElement.style.fontSize = SIZES[i];
  save("text", String(i));
  for (const b of document.querySelectorAll("[data-text]")) b.setAttribute("aria-pressed", String(Number(b.dataset.text) === i));
  return i;
}
let textSize = setTextSize(saved("text") == null ? 1 : Number(saved("text")));
for (const b of document.querySelectorAll("[data-text]")) b.addEventListener("click", () => {
  textSize = setTextSize(Number(b.dataset.text));
  window.dispatchEvent(new Event("resize")); // let the map re-measure
});

function loadFailed(el) {
  el.innerHTML = `<p class="lead">Ward data did not load.</p>
    <p class="note">Start the server with <code>uvicorn api:app --app-dir src</code> and reload this page.</p>`;
}
