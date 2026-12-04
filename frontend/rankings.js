// Rankings page: every ward in one table, with search, a risk-level filter and sortable columns.

let sortKey = "rank", sortDir = 1;
const rows = document.getElementById("rows");
const find = document.getElementById("find");
const band = document.getElementById("band");

const value = (w, key) => (key === "rank" ? rankOf(w) : w[key]);

function render() {
  const s = find.value.trim().toLowerCase();
  const shown = wards
    .filter((w) => !s || w.ward_name.toLowerCase().includes(s) || String(w.ward_id) === s)
    .filter((w) => !band.value || bandOf(w) === band.value)
    .sort((a, b) => {
      const x = value(a, sortKey), y = value(b, sortKey);
      return sortDir * (typeof x === "string" ? x.localeCompare(y) : x - y);
    });
  rows.innerHTML = shown.length ? shown.map(wardRow).join("")
    : `<tr><td colspan="7">No ward matches these filters. Clear the search box or choose “All levels”.</td></tr>`;
  document.getElementById("count").textContent =
    `Showing ${shown.length} of ${wards.length} wards. Ranks use the ${combine} method.`;
  for (const th of document.querySelectorAll("th[aria-sort]")) {
    const on = th.querySelector("button").dataset.sort === sortKey;
    th.setAttribute("aria-sort", on ? (sortDir > 0 ? "ascending" : "descending") : "none");
  }
}

document.querySelector("#ranking thead").addEventListener("click", (e) => {
  const key = e.target.closest("button")?.dataset.sort;
  if (!key) return;
  // Second click on the same column flips it. Temperature and people start highest-first.
  sortDir = key === sortKey ? -sortDir : (key === "lst_c" || key === "population" ? -1 : 1);
  sortKey = key;
  render();
});
document.getElementById("filters").addEventListener("submit", (e) => e.preventDefault());
document.getElementById("filters").addEventListener("input", (e) => {
  if (e.target.name === "combine") setCombine(e.target.value);
  render();
});
document.querySelector(`input[name=combine][value=${combine}]`).checked = true;

loadWards().then(render).catch((err) => {
  console.error(err);
  rows.innerHTML = `<tr><td colspan="7">Ward data did not load. Start the server with <code>uvicorn api:app --app-dir src</code> and reload.</td></tr>`;
});
