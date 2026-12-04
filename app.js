{
const STYLE_URL = "https://tiles.openfreemap.org/styles/liberty";
const KYOTO = [135.66, 34.95, 135.80, 35.05];
const MAX_ZOOM = 14; // OpenFreeMap tiles stop at z14; the map overzooms past that
const MAX_TILES = 6000;
const PINS = [
  ["Kyoto Station", 135.7588, 34.9858], ["Fushimi Inari", 135.7727, 34.9671],
  ["Kiyomizu-dera", 135.7850, 34.9949], ["Gion", 135.7788, 35.0037],
  ["Kinkaku-ji", 135.7292, 35.0394], ["Arashiyama", 135.6713, 35.0170]
];
const $ = id => document.getElementById(id);
const ls = {
  get: k => { try { return localStorage.getItem(k); } catch (e) { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch (e) {} }
};
let simOffline = false;
let tileTemplate = ls.get("tileTemplate");
let baseStyle = null;
let lastError = "";

// ---- IndexedDB: saved tiles ----
const dbp = new Promise((res, rej) => {
  const r = indexedDB.open("offline-map", 2);
  r.onupgradeneeded = () => {
    if (r.result.objectStoreNames.contains("tiles")) r.result.deleteObjectStore("tiles");
    r.result.createObjectStore("tiles");
  };
  r.onsuccess = () => res(r.result);
  r.onerror = () => rej(r.error);
});
const tx = async (mode, fn) => {
  const db = await dbp;
  return new Promise((res, rej) => {
    const t = db.transaction("tiles", mode), s = t.objectStore("tiles");
    const out = fn(s);
    t.oncomplete = () => res(out && "result" in out ? out.result : undefined);
    t.onerror = () => rej(t.error);
  });
};
const getTile = k => tx("readonly", s => s.get(k));
const putTile = (k, v) => tx("readwrite", s => s.put(v, k));
const hasKeys = () => tx("readonly", s => s.getAllKeys());

const online = () => navigator.onLine && !simOffline;

async function fetchTile(z, x, y, signal) {
  if (!tileTemplate) throw new Error("no tile address yet (style not loaded)");
  const url = tileTemplate.replace("{z}", z).replace("{x}", x).replace("{y}", y);
  const r = await fetch(url, { signal });
  if (r.status === 204 || r.status === 404) return new ArrayBuffer(0); // empty ocean/edge tile
  if (!r.ok) throw new Error(`HTTP ${r.status} from ${new URL(url).host}`);
  return r.arrayBuffer();
}

// ---- Tiles: saved copy first, network second ----
maplibregl.addProtocol("saved", async (params, ac) => {
  const [z, x, y] = params.url.replace("saved://", "").split("/").map(Number);
  const hit = await getTile(`${z}/${x}/${y}`);
  if (hit) return { data: hit };
  if (!online()) return { data: new ArrayBuffer(0) };
  try { return { data: await fetchTile(z, x, y, ac.signal) }; }
  catch (e) { lastError = e.message; return { data: new ArrayBuffer(0) }; }
});

// ---- Style: fetch OpenFreeMap's, remember it, point its tiles at saved:// ----
async function loadBaseStyle() {
  try {
    const st = await (await fetch(STYLE_URL)).json();
    const src = st.sources.openmaptiles;
    if (src && src.url) {
      const tj = await (await fetch(src.url)).json();
      tileTemplate = tj.tiles[0];
      ls.set("tileTemplate", tileTemplate);
    }
    ls.set("style", JSON.stringify(st));
    return st;
  } catch (e) {
    lastError = "Couldn't load map style: " + e.message;
    const saved = ls.get("style");
    if (saved) return JSON.parse(saved);
    throw e;
  }
}
function buildStyle() {
  const st = JSON.parse(JSON.stringify(baseStyle));
  // Drop the raster relief layer: it isn't part of what we save.
  const raster = Object.keys(st.sources).filter(k => st.sources[k].type === "raster");
  raster.forEach(k => delete st.sources[k]);
  st.layers = st.layers.filter(l => !raster.includes(l.source));
  st.sources.openmaptiles = {
    type: "vector", tiles: ["saved://{z}/{x}/{y}"], maxzoom: MAX_ZOOM,
    attribution: '<a href="https://openfreemap.org">OpenFreeMap</a> © <a href="https://openstreetmap.org/copyright">OpenStreetMap</a>'
  };
  return st;
}

// ---- Tile math ----
const lx = (lon, z) => Math.floor((lon + 180) / 360 * 2 ** z);
const ly = (lat, z) => {
  const r = lat * Math.PI / 180;
  return Math.floor((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * 2 ** z);
};
function tileList([w, s, e, n], zmax) {
  const out = [];
  for (let z = 0; z <= zmax; z++) {
    const lim = 2 ** z - 1, cl = v => Math.max(0, Math.min(lim, v));
    for (let x = cl(lx(w, z)); x <= cl(lx(e, z)); x++)
      for (let y = cl(ly(n, z)); y <= cl(ly(s, z)); y++) out.push([z, x, y]);
  }
  return out;
}
const mb = b => (b / 1048576).toFixed(1) + " MB";

let map = null, busy = false;
const viewBox = () => { const b = map.getBounds(); return [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()]; };

function estimate() {
  if (!map) return;
  const n = tileList(viewBox(), +$("detail").value).length;
  $("saveView").textContent = n > MAX_TILES ? "Zoom in to save" : `Save this view (${n} tiles)`;
  $("saveView").disabled = n > MAX_TILES || busy;
}

// Fonts and icons the style uses, so labels still draw offline (the service worker keeps them).
function styleExtras() {
  const urls = [];
  const fonts = new Set();
  for (const l of baseStyle.layers) {
    const f = l.layout && l.layout["text-font"];
    if (Array.isArray(f) && f.every(v => typeof v === "string")) fonts.add(f.join(","));
  }
  if (!fonts.size) fonts.add("Noto Sans Regular");
  for (const f of fonts) for (const r of ["0-255", "256-511", "8192-8447"])
    urls.push(baseStyle.glyphs.replace("{fontstack}", encodeURIComponent(f)).replace("{range}", r));
  const sprites = typeof baseStyle.sprite === "string" ? [baseStyle.sprite] : (baseStyle.sprite || []).map(s => s.url);
  for (const s of sprites) for (const ext of [".json", ".png", "@2x.json", "@2x.png"]) urls.push(s + ext);
  return urls;
}

// ---- Download a region ----
async function saveRegion(box, zmax, label) {
  if (!navigator.onLine) { $("msg").textContent = "You need a connection to save a map."; return; }
  busy = true; $("saveKyoto").disabled = $("saveView").disabled = true;
  try { await navigator.storage?.persist?.(); } catch (e) {}
  const have = new Set(await hasKeys());
  const todo = tileList(box, zmax).filter(([z, x, y]) => !have.has(`${z}/${x}/${y}`));
  let done = 0, bytes = 0, failed = 0, firstErr = "";
  const step = () => {
    $("prog").style.width = (todo.length ? done / todo.length * 100 : 100) + "%";
    $("msg").textContent = `Saving ${label}: ${done} of ${todo.length} tiles, ${mb(bytes)}`;
  };
  step();
  await Promise.all(styleExtras().map(u => fetch(u).catch(() => {})));
  let i = 0;
  const worker = async () => {
    while (i < todo.length) {
      const [z, x, y] = todo[i++];
      try {
        const data = await fetchTile(z, x, y);
        await putTile(`${z}/${x}/${y}`, data); bytes += data.byteLength;
      } catch (e) { failed++; firstErr = firstErr || e.message || String(e); }
      done++; if (done % 5 === 0 || done === todo.length) step();
    }
  };
  await Promise.all(Array.from({ length: 6 }, worker));
  if (failed && failed === todo.length) $("msg").textContent = `Couldn't download any tiles. Error: ${firstErr}`;
  else if (failed) $("msg").textContent = `Saved ${label}, but ${failed} tiles failed (${firstErr}). Tap again to retry them.`;
  else $("msg").textContent = todo.length ? `Saved ${label} (${mb(bytes)} new). Now try airplane mode.` : `${label} was already saved.`;
  busy = false; $("saveKyoto").disabled = false; estimate(); showStats();
}

async function showStats() {
  let n = 0;
  try { n = (await hasKeys()).length; } catch (e) {}
  let used = "";
  try { const est = await navigator.storage.estimate(); used = ` · ${mb(est.usage || 0)} used on this device`; } catch (e) {}
  $("stats").textContent = n ? `${n} map tiles saved${used}` : "Nothing saved yet.";
}

function showNet() {
  const on = online();
  $("net").textContent = on ? "Online" : (simOffline ? "Offline (pretend)" : "Offline");
  $("net").className = "pill" + (on ? "" : " off");
}

function refreshTiles() { if (map) map.setStyle(buildStyle(), { diff: false }); }

$("saveKyoto").onclick = () => { map.fitBounds([[KYOTO[0], KYOTO[1]], [KYOTO[2], KYOTO[3]]]); saveRegion(KYOTO, MAX_ZOOM, "Kyoto"); };
$("saveView").onclick = () => saveRegion(viewBox(), +$("detail").value, "this view");
$("detail").onchange = estimate;
$("sim").onchange = e => { simOffline = e.target.checked; showNet(); refreshTiles(); };
$("clear").onclick = async () => { await tx("readwrite", s => s.clear()); showStats(); estimate(); refreshTiles(); $("msg").textContent = "Cleared."; };
addEventListener("online", showNet); addEventListener("offline", showNet);
showNet(); showStats();

(async () => {
  try { baseStyle = await loadBaseStyle(); }
  catch (e) { $("msg").textContent = "Couldn't load the map style, and none is saved yet: " + e.message; return; }
  map = new maplibregl.Map({
    container: "map", style: buildStyle(), center: [135.755, 35.0], zoom: 12.3,
    attributionControl: { compact: true }
  });
  map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
  for (const [name, lng, lat] of PINS) {
    const el = document.createElement("div");
    el.className = "pin"; el.textContent = name;
    new maplibregl.Marker({ element: el }).setLngLat([lng, lat]).addTo(map);
  }
  map.on("moveend", estimate);
  map.on("load", estimate);
  map.on("idle", () => { if (lastError && !busy) { $("msg").textContent = "Map error: " + lastError; lastError = ""; } });
})();

if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
}
