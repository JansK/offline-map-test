export type Trip = { id: string; name: string; start_date: string | null; end_date: string | null; notes: string; place_count?: number };
export type Day = { id: string; trip_id: string; date: string | null; title: string; position: number };
export type List = { id: string; trip_id: string; name: string; position: number };
export type Place = {
  id: string; trip_id: string; day_id: string | null; list_id: string | null; position: number;
  name: string; lat: number | null; lng: number | null; address: string; category: string;
  notes: string; links: string[]; time: string;
};
export type TripDetail = { trip: Trip; days: Day[]; lists: List[]; places: Place[] };
export type SearchHit = { name: string; lat: number; lng: number; address: string; category: string; osm: string };

export class SignedOut extends Error {}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const r = await fetch("/api" + path, {
    method, credentials: "same-origin",
    headers: body !== undefined ? { "Content-Type": "application/json" } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  if (r.status === 401 && path !== "/login") throw new SignedOut();
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((j as any).error || `Request failed (${r.status})`);
  return j as T;
}

export const api = {
  login: (password: string) => call<{ ok: true }>("POST", "/login", { password }),
  logout: () => call("POST", "/logout", {}),
  me: () => call("GET", "/me"),
  trips: () => call<Trip[]>("GET", "/trips"),
  createTrip: (b: { name: string; start_date?: string; end_date?: string }) => call<TripDetail>("POST", "/trips", b),
  trip: (id: string) => call<TripDetail>("GET", `/trips/${id}`),
  updateTrip: (id: string, b: Partial<Trip>) => call<TripDetail>("PATCH", `/trips/${id}`, b),
  deleteTrip: (id: string) => call("DELETE", `/trips/${id}`),
  addDay: (id: string) => call<TripDetail>("POST", `/trips/${id}/days`, {}),
  updateDay: (id: string, b: { title: string }) => call<TripDetail>("PATCH", `/days/${id}`, b),
  deleteDay: (id: string) => call<TripDetail>("DELETE", `/days/${id}`),
  addList: (id: string, name: string) => call<TripDetail>("POST", `/trips/${id}/lists`, { name }),
  deleteList: (id: string) => call<TripDetail>("DELETE", `/lists/${id}`),
  addPlace: (tripId: string, b: Partial<Place> & { name: string; position?: number }) => call<Place>("POST", `/trips/${tripId}/places`, b),
  updatePlace: (id: string, b: Partial<Place>) => call<Place>("PATCH", `/places/${id}`, b),
  movePlace: (id: string, b: { day_id?: string; list_id?: string; position?: number }) => call<Place>("POST", `/places/${id}/move`, b),
  deletePlace: (id: string) => call<Place>("DELETE", `/places/${id}`),
  search: (q: string, near?: { lat: number; lng: number }) =>
    call<SearchHit[]>("GET", `/search?q=${encodeURIComponent(q)}${near ? `&lat=${near.lat}&lng=${near.lng}` : ""}`),
};

export const DAY_COLORS = ["#e4572e", "#2a9d8f", "#3a5ba0", "#d9912b", "#8e5ba6", "#4f9d4f", "#c2457a", "#2d8fb8"];
export const dayColor = (i: number) => DAY_COLORS[i % DAY_COLORS.length];

export function fmtDate(d: string | null, opts: Intl.DateTimeFormatOptions = { weekday: "short", month: "short", day: "numeric" }) {
  if (!d) return "";
  return new Date(d + "T12:00:00").toLocaleDateString(undefined, opts);
}
