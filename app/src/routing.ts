// Travel times between stops, from the OpenStreetMap routing service (OSRM).
// Falls back to a straight-line estimate when the service can't be reached.
export type Mode = "foot" | "car";
export type Leg = { minutes: number; km: number; estimate: boolean };
export type Route = { legs: Leg[]; line: [number, number][] };

const cache = new Map<string, Promise<Route>>();

function haversineKm(a: [number, number], b: [number, number]) {
  const R = 6371, r = Math.PI / 180;
  const dLat = (b[1] - a[1]) * r, dLng = (b[0] - a[0]) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[1] * r) * Math.cos(b[1] * r) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

function estimate(pts: [number, number][], mode: Mode): Route {
  const speed = mode === "foot" ? 4.5 : 30; // km/h, city-ish
  return {
    line: pts,
    legs: pts.slice(1).map((p, i) => {
      const km = haversineKm(pts[i], p) * 1.3; // streets aren't straight
      return { km, minutes: Math.max(1, Math.round(km / speed * 60)), estimate: true };
    }),
  };
}

export function route(pts: [number, number][], mode: Mode): Promise<Route> {
  if (pts.length < 2) return Promise.resolve({ legs: [], line: pts });
  const key = mode + pts.map(p => p.map(n => n.toFixed(5)).join(",")).join(";");
  let hit = cache.get(key);
  if (!hit) {
    const url = `https://routing.openstreetmap.de/routed-${mode}/route/v1/driving/${pts.map(p => p.join(",")).join(";")}?overview=full&geometries=geojson`;
    hit = fetch(url).then(r => r.ok ? r.json() : Promise.reject(r.status)).then((j: any) => {
      const r0 = j.routes?.[0];
      if (!r0) throw new Error("no route");
      return {
        line: r0.geometry.coordinates,
        legs: r0.legs.map((l: any) => ({ minutes: Math.max(1, Math.round(l.duration / 60)), km: l.distance / 1000, estimate: false })),
      } as Route;
    }).catch(() => { cache.delete(key); return estimate(pts, mode); });
    cache.set(key, hit);
  }
  return hit;
}

export const fmtLeg = (l: Leg, mode: Mode) =>
  `${l.estimate ? "about " : ""}${l.minutes >= 60 ? `${Math.floor(l.minutes / 60)} h ${l.minutes % 60} min` : `${l.minutes} min`} ${mode === "foot" ? "walk" : "drive"} · ${l.km < 1 ? `${Math.round(l.km * 1000)} m` : `${l.km.toFixed(1)} km`}`;
