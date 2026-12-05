// Data layer shared by the web API and the MCP tools.
// The schema is created on first use, so a fresh deploy needs no migration step.

export type Trip = { id: string; name: string; start_date: string | null; end_date: string | null; notes: string; created_at: string; updated_at: string };
export type Day = { id: string; trip_id: string; date: string | null; title: string; position: number };
export type List = { id: string; trip_id: string; name: string; position: number };
export type Place = {
  id: string; trip_id: string; day_id: string | null; list_id: string | null; position: number;
  name: string; lat: number | null; lng: number | null; address: string; category: string;
  notes: string; links: string[]; time: string; created_at: string;
};
export type TripDetail = { trip: Trip; days: Day[]; lists: List[]; places: Place[] };

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS trips (id TEXT PRIMARY KEY, name TEXT NOT NULL, start_date TEXT, end_date TEXT, notes TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS days (id TEXT PRIMARY KEY, trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE, date TEXT, title TEXT NOT NULL DEFAULT '', position INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS lists (id TEXT PRIMARY KEY, trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE, name TEXT NOT NULL, position INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS places (id TEXT PRIMARY KEY, trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE, day_id TEXT REFERENCES days(id) ON DELETE CASCADE, list_id TEXT REFERENCES lists(id) ON DELETE CASCADE, position INTEGER NOT NULL, name TEXT NOT NULL, lat REAL, lng REAL, address TEXT NOT NULL DEFAULT '', category TEXT NOT NULL DEFAULT '', notes TEXT NOT NULL DEFAULT '', links TEXT NOT NULL DEFAULT '[]', time TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS places_trip ON places(trip_id)`,
  `CREATE INDEX IF NOT EXISTS days_trip ON days(trip_id)`,
];

let ready: Promise<void> | null = null;
export function ensureSchema(db: D1Database) {
  ready ??= db.batch(SCHEMA.map(s => db.prepare(s))).then(() => undefined).catch(e => { ready = null; throw e; });
  return ready;
}

export class NotFound extends Error {}
export class BadInput extends Error {}

const id = () => crypto.randomUUID().replace(/-/g, "").slice(0, 12);
const now = () => new Date().toISOString();
const rowToPlace = (r: any): Place => ({ ...r, links: safeLinks(r.links) });
function safeLinks(v: string): string[] { try { const a = JSON.parse(v); return Array.isArray(a) ? a.map(String) : []; } catch { return []; } }

function datesBetween(start: string, end: string): string[] {
  const out: string[] = [];
  const d = new Date(start + "T00:00:00Z"), e = new Date(end + "T00:00:00Z");
  if (isNaN(+d) || isNaN(+e) || e < d) throw new BadInput("end_date must be on or after start_date (YYYY-MM-DD)");
  while (d <= e && out.length < 90) { out.push(d.toISOString().slice(0, 10)); d.setUTCDate(d.getUTCDate() + 1); }
  return out;
}

export async function listTrips(db: D1Database) {
  await ensureSchema(db);
  const r = await db.prepare(`SELECT t.*, (SELECT COUNT(*) FROM places p WHERE p.trip_id = t.id) AS place_count FROM trips t ORDER BY COALESCE(t.start_date, t.created_at) DESC`).all<Trip & { place_count: number }>();
  return r.results;
}

export async function getTrip(db: D1Database, tripId: string): Promise<TripDetail> {
  await ensureSchema(db);
  const [t, d, l, p] = await db.batch([
    db.prepare(`SELECT * FROM trips WHERE id = ?`).bind(tripId),
    db.prepare(`SELECT * FROM days WHERE trip_id = ? ORDER BY position`).bind(tripId),
    db.prepare(`SELECT * FROM lists WHERE trip_id = ? ORDER BY position`).bind(tripId),
    db.prepare(`SELECT * FROM places WHERE trip_id = ? ORDER BY position`).bind(tripId),
  ]);
  const trip = t.results[0] as Trip | undefined;
  if (!trip) throw new NotFound(`No trip with id ${tripId}`);
  return { trip, days: d.results as Day[], lists: l.results as List[], places: (p.results as any[]).map(rowToPlace) };
}

export async function createTrip(db: D1Database, input: { name: string; start_date?: string | null; end_date?: string | null; notes?: string }) {
  await ensureSchema(db);
  const tid = id(), ts = now();
  const start = input.start_date || null, end = input.end_date || input.start_date || null;
  const dates = start && end ? datesBetween(start, end) : [];
  const stmts = [db.prepare(`INSERT INTO trips (id, name, start_date, end_date, notes, created_at, updated_at) VALUES (?,?,?,?,?,?,?)`).bind(tid, input.name, start, end, input.notes ?? "", ts, ts)];
  dates.forEach((date, i) => stmts.push(db.prepare(`INSERT INTO days (id, trip_id, date, title, position) VALUES (?,?,?,?,?)`).bind(id(), tid, date, "", i)));
  ["Places to visit", "Restaurants"].forEach((name, i) => stmts.push(db.prepare(`INSERT INTO lists (id, trip_id, name, position) VALUES (?,?,?,?)`).bind(id(), tid, name, i)));
  await db.batch(stmts);
  return getTrip(db, tid);
}

export async function updateTrip(db: D1Database, tripId: string, f: { name?: string; notes?: string; start_date?: string; end_date?: string }) {
  const cur = (await getTrip(db, tripId));
  const stmts = [db.prepare(`UPDATE trips SET name = ?, notes = ?, start_date = ?, end_date = ?, updated_at = ? WHERE id = ?`)
    .bind(f.name ?? cur.trip.name, f.notes ?? cur.trip.notes, f.start_date ?? cur.trip.start_date, f.end_date ?? cur.trip.end_date, now(), tripId)];
  // New dates: add any missing days, keep existing ones (and their places).
  const start = f.start_date ?? cur.trip.start_date, end = f.end_date ?? cur.trip.end_date;
  if ((f.start_date || f.end_date) && start && end) {
    const have = new Set(cur.days.map(d => d.date));
    let pos = cur.days.length;
    for (const date of datesBetween(start, end)) if (!have.has(date))
      stmts.push(db.prepare(`INSERT INTO days (id, trip_id, date, title, position) VALUES (?,?,?,?,?)`).bind(id(), tripId, date, "", pos++));
  }
  await db.batch(stmts);
  if (f.start_date || f.end_date) await renumberDaysByDate(db, tripId);
  return getTrip(db, tripId);
}

async function renumberDaysByDate(db: D1Database, tripId: string) {
  const days = (await db.prepare(`SELECT id FROM days WHERE trip_id = ? ORDER BY date IS NULL, date, position`).bind(tripId).all<{ id: string }>()).results;
  await db.batch(days.map((d, i) => db.prepare(`UPDATE days SET position = ? WHERE id = ?`).bind(i, d.id)));
}

export async function deleteTrip(db: D1Database, tripId: string) {
  await ensureSchema(db);
  await db.batch([
    db.prepare(`DELETE FROM places WHERE trip_id = ?`).bind(tripId),
    db.prepare(`DELETE FROM days WHERE trip_id = ?`).bind(tripId),
    db.prepare(`DELETE FROM lists WHERE trip_id = ?`).bind(tripId),
    db.prepare(`DELETE FROM trips WHERE id = ?`).bind(tripId),
  ]);
}

export async function addDay(db: D1Database, tripId: string, f: { date?: string; title?: string }) {
  const t = await getTrip(db, tripId);
  await db.prepare(`INSERT INTO days (id, trip_id, date, title, position) VALUES (?,?,?,?,?)`).bind(id(), tripId, f.date ?? null, f.title ?? "", t.days.length).run();
  if (f.date) await renumberDaysByDate(db, tripId);
  return getTrip(db, tripId);
}

export async function updateDay(db: D1Database, dayId: string, f: { title?: string }) {
  await ensureSchema(db);
  const r = await db.prepare(`UPDATE days SET title = COALESCE(?, title) WHERE id = ? RETURNING trip_id`).bind(f.title ?? null, dayId).first<{ trip_id: string }>();
  if (!r) throw new NotFound(`No day with id ${dayId}`);
  return getTrip(db, r.trip_id);
}

export async function addList(db: D1Database, tripId: string, name: string) {
  const t = await getTrip(db, tripId);
  await db.prepare(`INSERT INTO lists (id, trip_id, name, position) VALUES (?,?,?,?)`).bind(id(), tripId, name, t.lists.length).run();
  return getTrip(db, tripId);
}

export async function deleteSection(db: D1Database, kind: "day" | "list", sectionId: string) {
  await ensureSchema(db);
  const table = kind === "day" ? "days" : "lists", col = kind === "day" ? "day_id" : "list_id";
  const r = await db.prepare(`SELECT trip_id FROM ${table} WHERE id = ?`).bind(sectionId).first<{ trip_id: string }>();
  if (!r) throw new NotFound(`No ${kind} with id ${sectionId}`);
  await db.batch([db.prepare(`DELETE FROM places WHERE ${col} = ?`).bind(sectionId), db.prepare(`DELETE FROM ${table} WHERE id = ?`).bind(sectionId)]);
  return getTrip(db, r.trip_id);
}

type Target = { day_id?: string | null; list_id?: string | null };
async function checkTarget(db: D1Database, tripId: string, t: Target) {
  if (!!t.day_id === !!t.list_id) throw new BadInput("Give exactly one of day_id or list_id");
  const table = t.day_id ? "days" : "lists";
  const ok = await db.prepare(`SELECT 1 FROM ${table} WHERE id = ? AND trip_id = ?`).bind(t.day_id || t.list_id, tripId).first();
  if (!ok) throw new NotFound(`That ${t.day_id ? "day" : "list"} isn't part of this trip`);
}
async function containerIds(db: D1Database, t: Target) {
  const col = t.day_id ? "day_id" : "list_id";
  return (await db.prepare(`SELECT id FROM places WHERE ${col} = ? ORDER BY position`).bind(t.day_id || t.list_id).all<{ id: string }>()).results.map(r => r.id);
}
const renumber = (db: D1Database, ids: string[]) => ids.map((pid, i) => db.prepare(`UPDATE places SET position = ? WHERE id = ?`).bind(i, pid));

export type PlaceInput = { name: string; lat?: number | null; lng?: number | null; address?: string; category?: string; notes?: string; links?: string[]; time?: string };

export async function addPlace(db: D1Database, tripId: string, target: Target & { position?: number }, p: PlaceInput) {
  await ensureSchema(db);
  await checkTarget(db, tripId, target);
  const pid = id();
  const ids = await containerIds(db, target);
  const at = Math.max(0, Math.min(target.position ?? ids.length, ids.length));
  ids.splice(at, 0, pid);
  await db.batch([
    db.prepare(`INSERT INTO places (id, trip_id, day_id, list_id, position, name, lat, lng, address, category, notes, links, time, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .bind(pid, tripId, target.day_id ?? null, target.list_id ?? null, at, p.name, p.lat ?? null, p.lng ?? null, p.address ?? "", p.category ?? "", p.notes ?? "", JSON.stringify(p.links ?? []), p.time ?? "", now()),
    ...renumber(db, ids),
  ]);
  return getPlace(db, pid);
}

export async function getPlace(db: D1Database, placeId: string) {
  await ensureSchema(db);
  const r = await db.prepare(`SELECT * FROM places WHERE id = ?`).bind(placeId).first();
  if (!r) throw new NotFound(`No place with id ${placeId}`);
  return rowToPlace(r);
}

export async function updatePlace(db: D1Database, placeId: string, f: Partial<PlaceInput>) {
  const cur = await getPlace(db, placeId);
  const n = { ...cur, ...Object.fromEntries(Object.entries(f).filter(([, v]) => v !== undefined)) } as Place;
  await db.prepare(`UPDATE places SET name=?, lat=?, lng=?, address=?, category=?, notes=?, links=?, time=? WHERE id = ?`)
    .bind(n.name, n.lat, n.lng, n.address, n.category, n.notes, JSON.stringify(n.links ?? []), n.time, placeId).run();
  return getPlace(db, placeId);
}

export async function movePlace(db: D1Database, placeId: string, target: Target & { position?: number }) {
  const cur = await getPlace(db, placeId);
  await checkTarget(db, cur.trip_id, target);
  const from = await containerIds(db, { day_id: cur.day_id, list_id: cur.list_id });
  const same = (target.day_id ?? null) === cur.day_id && (target.list_id ?? null) === cur.list_id;
  const to = same ? from : await containerIds(db, target);
  from.splice(from.indexOf(placeId), 1);
  const at = Math.max(0, Math.min(target.position ?? to.length, to.length));
  to.splice(at, 0, placeId);
  await db.batch([
    db.prepare(`UPDATE places SET day_id = ?, list_id = ? WHERE id = ?`).bind(target.day_id ?? null, target.list_id ?? null, placeId),
    ...(same ? [] : renumber(db, from)),
    ...renumber(db, to),
  ]);
  return getPlace(db, placeId);
}

export async function deletePlace(db: D1Database, placeId: string) {
  const cur = await getPlace(db, placeId);
  await db.prepare(`DELETE FROM places WHERE id = ?`).bind(placeId).run();
  const rest = await containerIds(db, { day_id: cur.day_id, list_id: cur.list_id });
  if (rest.length) await db.batch(renumber(db, rest));
  return cur;
}

// ---- Place search (OpenStreetMap data via Photon) ----
export type SearchHit = { name: string; lat: number; lng: number; address: string; category: string; osm: string };
export async function searchPlaces(query: string, near?: { lat: number; lng: number }, limit = 8): Promise<SearchHit[]> {
  const u = new URL("https://photon.komoot.io/api/");
  u.searchParams.set("q", query);
  u.searchParams.set("limit", String(limit));
  u.searchParams.set("lang", "en");
  if (near) { u.searchParams.set("lat", String(near.lat)); u.searchParams.set("lon", String(near.lng)); }
  const r = await fetch(u, { headers: { "User-Agent": "personal-trip-planner/0.1" } });
  if (!r.ok) throw new Error(`Place search failed (HTTP ${r.status})`);
  const j: any = await r.json();
  return (j.features ?? []).map((f: any) => {
    const p = f.properties ?? {};
    const street = [p.housenumber, p.street].filter(Boolean).join(" ");
    const address = [street, p.district, p.city ?? p.town ?? p.village, p.state, p.country].filter(Boolean).join(", ");
    return { name: p.name ?? street ?? query, lat: f.geometry.coordinates[1], lng: f.geometry.coordinates[0], address, category: p.osm_value ?? "", osm: `${p.osm_type ?? ""}${p.osm_id ?? ""}` };
  });
}

export function tripCenter(t: TripDetail) {
  const pts = t.places.filter(p => p.lat != null && p.lng != null);
  if (!pts.length) return undefined;
  return { lat: pts.reduce((s, p) => s + p.lat!, 0) / pts.length, lng: pts.reduce((s, p) => s + p.lng!, 0) / pts.length };
}
