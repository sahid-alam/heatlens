// Home page: the ward mosaic, key findings and the top of the ranking. All figures come from the data.

// Draw every ward as an SVG path. Plain equirectangular projection, with longitude
// shrunk by cos(latitude): at city scale that is indistinguishable from the real thing.
function drawMosaic(geojson) {
  const svg = document.getElementById("mosaic");
  const polys = (g) => (g.type === "Polygon" ? [g.coordinates] : g.coordinates);
  let [x0, x1, y0, y1] = [Infinity, -Infinity, Infinity, -Infinity];
  for (const f of geojson.features) for (const [x, y] of polys(f.geometry).flat(2)) {
    x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
  }
  const k = Math.cos(((y0 + y1) / 2) * Math.PI / 180) * 1000;
  const xy = ([lon, lat]) => `${((lon - x0) * k).toFixed(1)},${((y1 - lat) * 1000).toFixed(1)}`;
  svg.setAttribute("viewBox", `-2 -2 ${(x1 - x0) * k + 4} ${(y1 - y0) * 1000 + 4}`);

  svg.innerHTML = geojson.features.map((f) => {
    const w = f.properties;
    const d = polys(f.geometry).map((poly) => poly.map((ring) => `M${ring.map(xy).join("L")}Z`).join("")).join("");
    return `<path d="${d}" data-ward="${w.ward_id}" fill="${colorFor("lst_c", w.lst_c)}"></path>`;
  }).join("");

  const note = document.getElementById("mosaic-note");
  const resting = note.textContent;
  svg.addEventListener("mouseover", (e) => {
    const w = byId.get(Number(e.target.dataset.ward));
    if (w) e.target.parentNode.appendChild(e.target); // draw the hovered ward's outline on top of its neighbours
    if (w) note.textContent = `${w.ward_name}, ward ${w.ward_id}: ${fmt("lst_c", w.lst_c)} °C`;
  });
  svg.addEventListener("mouseleave", () => (note.textContent = resting));
  svg.addEventListener("click", (e) => {
    if (e.target.dataset.ward) location.href = `map.html#ward=${e.target.dataset.ward}`;
  });

  svg.classList.remove("loading");
  // Wards appear from coolest to hottest.
  window.HL?.revealMosaic(svg, [...wards].sort((a, b) => a.lst_c - b.lst_c).map((w) => w.ward_id));

  const b = breaks.lst_c, c = LAYERS.lst_c.colors;
  document.getElementById("mosaic-key").innerHTML =
    `<span>${fmt("lst_c", Math.min(...wards.map((w) => w.lst_c)))} °C</span>` +
    c.map((col, i) => `<i style="background:${col}" title="${i ? fmt("lst_c", b[i - 1]) : ""}"></i>`).join("") +
    `<span>${fmt("lst_c", Math.max(...wards.map((w) => w.lst_c)))} °C</span>`;
}

function findings() {
  const byTemp = [...wards].sort((a, b) => a.lst_c - b.lst_c);
  const cool = byTemp[0], hot = byTemp[byTemp.length - 1];
  const top = [...wards].sort((a, b) => rankOf(a) - rankOf(b)).slice(0, TOP);
  const people = top.reduce((s, w) => s + w.population, 0);
  // Main SHAP driver per ward: the factor with the largest effect, either way.
  const builtUpMain = wards.filter((w) => {
    const eff = Object.keys(DRIVERS).map((k) => Math.abs(w[k] ?? 0));
    return Math.abs(w.shap_ndbi ?? 0) === Math.max(...eff) && eff.some((e) => e > 0);
  }).length;
  const roofWards = wards.filter((w) => w.pct_heat_roof > 1 / 3).length;

  document.getElementById("findings").innerHTML = [
    `<strong><span class="cu">${(hot.lst_c - cool.lst_c).toFixed(1)}</span> °C apart</strong> The hottest ward, ${esc(hot.ward_name)}, averages ${fmt("lst_c", hot.lst_c)} °C at the surface in summer; the coolest, ${esc(cool.ward_name)}, ${fmt("lst_c", cool.lst_c)} °C.`,
    `<strong><span class="cu">${lakh(people)}</span> people</strong> live in the ${TOP} highest-risk wards, ${pct(people / city.population)} of the city's population.`,
    `<strong><span class="cu">${builtUpMain}</span> of ${wards.length} wards</strong> have built-up surface as the biggest single factor in their temperature.`,
    `<strong><span class="cu">${roofWards}</span> wards</strong> have more than a third of homes under metal, asbestos, plastic or thatch roofs, which trap heat indoors.`,
  ].map((t) => `<li data-reveal>${t}</li>`).join("");
  const ul = document.getElementById("findings");
  window.HL?.loaded(ul);
  window.HL?.scan(ul);
}

function topTable() {
  const top = [...wards].sort((a, b) => rankOf(a) - rankOf(b)).slice(0, 10);
  const tbody = document.getElementById("top");
  tbody.innerHTML = top.map(wardRow).join("");
  for (const tr of tbody.rows) tr.setAttribute("data-reveal", "");
  window.HL?.loaded(tbody);
  window.HL?.scan(tbody);
  document.getElementById("top-note").textContent =
    `The 10 highest-risk wards, ranked by heat, people and fragile housing together (${combine} method).`;
}

// While the ward data loads: placeholders the same size as the real content, and a progress bar.
document.getElementById("mosaic").classList.add("loading");
window.HL?.skeletonFindings(document.getElementById("findings"), 4);
window.HL?.skeletonRows(document.getElementById("top"), 10);

loadWards().then((geojson) => {
  drawMosaic(geojson);
  findings();
  topTable();
  window.HL?.done();
}).catch((err) => {
  console.error(err);
  document.getElementById("mosaic").classList.remove("loading");
  loadFailed(document.getElementById("findings"));
  window.HL?.loaded(document.getElementById("findings"));
  document.getElementById("top").innerHTML = `<tr><td colspan="7">Ward data did not load.</td></tr>`;
  window.HL?.loaded(document.getElementById("top"));
  window.HL?.done();
});
