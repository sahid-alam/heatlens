// 3D view of the ward map (MapLibre GL JS). Only buildings are 3D: real OpenStreetMap buildings at their
// mapped height, each tinted with its ward's colour. The wards themselves stay flat on the ground.
// map.js decides when to show it; if MapLibre or WebGL is missing, the 2D Leaflet map is used instead.
// Shares the globals from common.js (wards, field, colorFor, NO_DATA, fmt, LAYERS).

const Map3D = (() => {
  const STYLE_URL = "https://tiles.openfreemap.org/styles/positron"; // no key, no account
  const BLANK_STYLE = { version: 8, sources: {}, layers: [{ id: "bg", type: "background", paint: { "background-color": "#eef1f4" } }] };
  const Z_BLD = [13.4, 14.4];   // buildings fade in between these zooms (the tiles carry buildings from z13)
  const Z_NEAR = 14;            // choosing a ward flies at least this close, so its buildings show
  const GREY = "#cfc8bf";       // buildings outside every ward, or not tinted yet

  let map, box, tip, geo, bounds, ready = false;
  let state = { layer: "lst_c", selected: null };
  let hover = null, onSelect = () => {}, tipText = () => "", inset = () => 0; // inset: px of the map hidden under the ward card, on the left

  const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
  const available = () => {
    if (typeof maplibregl === "undefined") return false;
    try {
      const c = document.createElement("canvas");
      return !!(c.getContext("webgl2") || c.getContext("webgl"));
    } catch { return false; }
  };

  function boundsOf(geometry) {
    let w = 180, s = 90, e = -180, n = -90;
    (function walk(c) {
      if (typeof c[0] === "number") { w = Math.min(w, c[0]); e = Math.max(e, c[0]); s = Math.min(s, c[1]); n = Math.max(n, c[1]); }
      else c.forEach(walk);
    })(geometry.coordinates);
    return [[w, s], [e, n]];
  }
  const merge = (a, b) => [[Math.min(a[0][0], b[0][0]), Math.min(a[0][1], b[0][1])], [Math.max(a[1][0], b[1][0]), Math.max(a[1][1], b[1][1])]];

  // Flat ward colours on the ground. Strong when zoomed out; a light wash under the buildings up close.
  function paint() {
    if (!ready) return;
    map.getSource("wards").setData({ type: "FeatureCollection", features: geo.features.map((f) => ({
      type: "Feature", geometry: f.geometry,
      properties: { ward_id: f.properties.ward_id, _c: colorFor(state.layer, f.properties[field(state.layer)]) },
    })) });
    map.setFilter("line-sel", ["==", ["get", "ward_id"], state.selected ?? -1]);
    map.setFilter("line-hover", ["==", ["get", "ward_id"], hover ?? -1]);
    tintColors();
  }

  function addLayers() {
    map.addSource("wards", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
    // Flat layers go under the basemap labels; the buildings go on top of everything flat.
    const labels = map.getStyle().layers.find((l) => l.type === "symbol")?.id;
    map.addLayer({
      id: "wards-fill", type: "fill", source: "wards",
      paint: { "fill-color": ["get", "_c"], "fill-opacity": ["interpolate", ["linear"], ["zoom"], 12, 0.72, Z_BLD[1], 0.25] },
    }, labels);
    map.addLayer({ id: "wards-line", type: "line", source: "wards", paint: { "line-color": "#ffffff", "line-width": 0.8, "line-opacity": 0.8 } }, labels);
    const outline = (id, color, width) => map.addLayer({
      id, type: "line", source: "wards", filter: ["==", ["get", "ward_id"], -1],
      layout: { "line-join": "round" }, paint: { "line-color": color, "line-width": width },
    }, labels);
    outline("line-hover", "#17242d", 2.5);
    outline("line-sel", "#ffbf47", 4);
    // Real buildings from the basemap tiles, at their mapped height (render_height), never scaled.
    if (map.getSource("openmaptiles")) {
      if (map.getLayer("building")) map.setLayoutProperty("building", "visibility", "none"); // flat footprints replaced by these
      map.addLayer({
        id: "buildings3d", type: "fill-extrusion", source: "openmaptiles", "source-layer": "building", minzoom: 13,
        paint: {
          "fill-extrusion-color": GREY,
          "fill-extrusion-height": ["max", 2, ["to-number", ["get", "render_height"], 5]],
          "fill-extrusion-base": ["to-number", ["get", "render_min_height"], 0],
          "fill-extrusion-opacity": ["interpolate", ["linear"], ["zoom"], Z_BLD[0], 0, Z_BLD[1], 0.95],
          "fill-extrusion-vertical-gradient": true,
        },
      });
    }
    styleBasemap();
  }

  // Lakes and parks are the cooling claim, so make them clearly blue and green; summer-afternoon sun from the west.
  function styleBasemap() {
    const set = (id, prop, val) => { if (map.getLayer(id)) map.setPaintProperty(id, prop, val); };
    set("water", "fill-color", "#7fb8e6");
    set("waterway", "line-color", "#7fb8e6");
    set("park", "fill-color", "#a9d98f");
    set("landcover_wood", "fill-color", "#bfe0ac");
    map.setLight({ anchor: "map", position: [1.4, 270, 55], color: "#fff1dc", intensity: 0.5 });
  }

  // ---- buildings tinted by their ward's colour class ----
  // MapLibre cannot sample one layer from another, so each building (feature id, set once) is matched to a ward
  // by its centre point and given that ward's id as feature state. The colour rule then maps ward id to colour.
  const done = new Set();
  let wardIndex = null, tintTimer = 0, tintBusy = false;

  function indexWards() {
    wardIndex = geo.features.map((f) => {
      const polys = f.geometry.type === "Polygon" ? [f.geometry.coordinates] : f.geometry.coordinates;
      const [[w, s], [e, n]] = boundsOf(f.geometry);
      return { id: f.properties.ward_id, polys, w, s, e, n };
    });
  }
  function inRing(x, y, ring) {
    let c = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i], [xj, yj] = ring[j];
      if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
    }
    return c;
  }
  function wardOf(x, y) {
    for (const w of wardIndex) {
      if (x < w.w || x > w.e || y < w.s || y > w.n) continue;
      for (const p of w.polys) if (inRing(x, y, p[0]) && !p.slice(1).some((h) => inRing(x, y, h))) return w.id;
    }
    return null;
  }
  function centre(g) {
    const ring = g.type === "Polygon" ? g.coordinates[0] : g.coordinates[0]?.[0];
    if (!ring?.length) return null;
    let x = 0, y = 0;
    for (const p of ring) { x += p[0]; y += p[1]; }
    return [x / ring.length, y / ring.length];
  }

  function tintSoon() {
    if (!ready || !map.getLayer("buildings3d") || map.getZoom() < 13) return;
    clearTimeout(tintTimer);
    tintTimer = setTimeout(tint, 200);
  }
  function tint() {
    if (tintBusy) { tintTimer = setTimeout(tint, 300); return; }
    const fresh = [];
    for (const f of map.querySourceFeatures("openmaptiles", { sourceLayer: "building" })) {
      if (f.id == null || done.has(f.id)) continue;
      done.add(f.id);
      fresh.push(f);
    }
    if (!fresh.length) return;
    tintBusy = true;
    let i = 0;
    (function chunk() { // in slices, so a dense tile never blocks the page
      const end = Math.min(i + 800, fresh.length);
      for (; i < end; i++) {
        const c = centre(fresh[i].geometry);
        const w = c && wardOf(c[0], c[1]);
        if (w != null) map.setFeatureState({ source: "openmaptiles", sourceLayer: "building", id: fresh[i].id }, { w });
      }
      if (i < fresh.length) setTimeout(chunk, 0); else tintBusy = false;
    })();
  }
  // Ward id -> colour for the layer being shown.
  function tintColors() {
    if (!map.getLayer("buildings3d")) return;
    const layer = state.layer;
    const rule = ["match", ["feature-state", "w"]];
    for (const w of wards) rule.push(w.ward_id, colorFor(layer, w[field(layer)]));
    rule.push(GREY);
    map.setPaintProperty("buildings3d", "fill-extrusion-color", rule);
  }

  function setHover(id, point) {
    if (id !== hover) {
      hover = id;
      if (ready) map.setFilter("line-hover", ["==", ["get", "ward_id"], hover ?? -1]);
    }
    map.getCanvas().style.cursor = id ? "pointer" : "";
    if (!id) { tip.hidden = true; return; }
    tip.textContent = tipText(id);
    tip.hidden = false;
    const x = Math.min(point.x + 14, box.clientWidth - tip.offsetWidth - 6);
    tip.style.transform = `translate(${Math.max(6, x)}px, ${Math.max(6, point.y - tip.offsetHeight - 10)}px)`;
  }
  const wardAt = (point) => map.queryRenderedFeatures(point, { layers: ["wards-fill"] })[0]?.properties.ward_id ?? null;

  async function init(el, geojson, opts) {
    if (!available()) throw new Error("WebGL or MapLibre is not available");
    box = el; geo = geojson; onSelect = opts.onSelect; tipText = opts.tipText; inset = opts.inset ?? inset;
    bounds = geojson.features.map((f) => boundsOf(f.geometry)).reduce(merge);
    // The basemap is a convenience: if its style cannot be fetched, the wards still draw on a plain background (no buildings).
    const style = await fetch(STYLE_URL).then((r) => (r.ok ? r.json() : Promise.reject())).catch(() => BLANK_STYLE);
    tip = document.createElement("div");
    tip.className = "tip3d"; tip.hidden = true; tip.setAttribute("aria-hidden", "true");
    map = new maplibregl.Map({
      container: el, style, bounds, fitBoundsOptions: { padding: 30 },
      pitch: 0, maxPitch: 75, attributionControl: { compact: true }, cooperativeGestures: false,
    });
    el.appendChild(tip);
    map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), "bottom-right");
    await new Promise((res, rej) => { map.once("load", res); map.once("error", (e) => !ready && !map.loaded() && rej(e.error)); });
    addLayers();
    indexWards();
    ready = true;
    map.on("sourcedata", (e) => { if (e.sourceId === "openmaptiles" && e.isSourceLoaded) tintSoon(); });
    map.on("moveend", tintSoon);
    map.on("mousemove", (e) => setHover(wardAt(e.point), e.point));
    map.on("mouseout", () => setHover(null));
    map.on("movestart", () => setHover(null)); // the tooltip would point at the wrong ward while the camera moves
    map.on("click", (e) => { const id = wardAt(e.point); if (id) onSelect(id); });
    new ResizeObserver(() => map.resize()).observe(el);
    paint();
  }

  const camera = (b, extra = {}) => map.cameraForBounds(b, { padding: { top: 50, bottom: 40, left: 30 + inset(), right: 30 }, ...extra });
  function flyTo(id, instant) {
    const f = geo.features.find((x) => x.properties.ward_id === id);
    if (!f || !ready) return;
    const pitch = Math.max(map.getPitch(), 55);
    const cam = camera(boundsOf(f.geometry), { maxZoom: 15 });
    const zoom = Math.max(cam.zoom, Z_NEAR); // close enough that the ward's buildings stand up
    map.flyTo({ ...cam, zoom, pitch, bearing: map.getBearing() || -18, duration: instant || reduced() ? 0 : 1800, essential: true });
  }
  function reset(instant) {
    if (!ready) return;
    const cam = camera(bounds);
    map.flyTo({ ...cam, pitch: 55, bearing: -18, duration: instant || reduced() ? 0 : 1400, essential: true });
  }

  // Fly in to street level over the selected ward (or the middle of the current view) where buildings show.
  function closeUp(id, instant) {
    if (!ready) return;
    const f = id && geo.features.find((x) => x.properties.ward_id === id);
    const center = f ? (() => { const [[w, s], [e, n]] = boundsOf(f.geometry); return [(w + e) / 2, (s + n) / 2]; })() : map.getCenter();
    map.flyTo({ center, offset: [inset() / 2, 0], zoom: 15.2, pitch: 62, bearing: map.getBearing() || -18, duration: instant || reduced() ? 0 : 2200, essential: true });
  }

  return {
    closeUp, buildingZoom: Z_BLD[1], available, init, reset, flyTo,
    set(patch) { state = { ...state, ...patch }; paint(); },
    resize() { if (ready) map.resize(); },
    intro() { if (ready && !reduced()) { map.jumpTo({ pitch: 0, bearing: 0 }); reset(); } else reset(true); },
    get ready() { return ready; },
    get map() { return map; },
  };
})();
