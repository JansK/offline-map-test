import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { z } from "zod";
import * as db from "./db";

const ok = (data: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(data, null, 1) }] });
const fail = (e: unknown) => ({ isError: true, content: [{ type: "text" as const, text: e instanceof Error ? e.message : String(e) }] });
const wrap = <A,>(fn: (a: A) => Promise<unknown>) => async (a: A) => { try { return ok(await fn(a)); } catch (e) { return fail(e); } };

// Shape a trip for Claude: sections in order, each with its places in order.
function tripView(t: db.TripDetail) {
  const sec = (key: "day_id" | "list_id", sid: string) => t.places.filter(p => p[key] === sid).map(p => ({
    place_id: p.id, name: p.name, time: p.time || undefined, address: p.address || undefined, category: p.category || undefined,
    lat: p.lat, lng: p.lng, notes: p.notes || undefined, links: p.links.length ? p.links : undefined,
  }));
  return {
    trip_id: t.trip.id, name: t.trip.name, start_date: t.trip.start_date, end_date: t.trip.end_date, notes: t.trip.notes || undefined,
    days: t.days.map((d, i) => ({ day_id: d.id, day_number: i + 1, date: d.date, title: d.title || undefined, places: sec("day_id", d.id) })),
    lists: t.lists.map(l => ({ list_id: l.id, name: l.name, places: sec("list_id", l.id) })),
  };
}

const placeFields = {
  name: z.string().min(1).describe("Place name, e.g. 'Fushimi Inari Taisha'"),
  lat: z.number().optional().describe("Latitude. Get it from search_places if you don't have it."),
  lng: z.number().optional().describe("Longitude"),
  address: z.string().optional(),
  category: z.string().optional().describe("e.g. restaurant, museum, shrine, hotel"),
  notes: z.string().optional().describe("Free-form notes: why go, what to order, booking info"),
  links: z.array(z.string()).optional().describe("Related URLs"),
  time: z.string().optional().describe("Planned time on that day, e.g. '09:30' or 'Afternoon'"),
};
const target = {
  day_id: z.string().optional().describe("Put it on this day (from get_trip). Give day_id or list_id, not both."),
  list_id: z.string().optional().describe("Put it in this list (from get_trip), e.g. 'Restaurants'"),
  position: z.number().int().min(0).optional().describe("0-based position in that day or list. Omit to add at the end."),
};

function buildServer(env: Env) {
  const s = new McpServer({ name: "trip-planner", version: "0.1.0" }, {
    instructions: "Kevin's personal trip planner. Call list_trips, then get_trip to see a trip's days and lists with ids. Days hold the itinerary in visiting order; lists hold ideas not yet scheduled. Use search_places to get coordinates before add_place so places show on the map.",
  });
  const DB = env.DB;

  s.registerTool("list_trips", { description: "List all trips with dates and how many places each has.", inputSchema: {}, annotations: { readOnlyHint: true } },
    wrap(async () => (await db.listTrips(DB)).map(t => ({ trip_id: t.id, name: t.name, start_date: t.start_date, end_date: t.end_date, places: (t as any).place_count }))));

  s.registerTool("get_trip", { description: "Get a trip: its days (itinerary, in order) and lists, each with places, ids, notes and coordinates.", inputSchema: { trip_id: z.string() }, annotations: { readOnlyHint: true } },
    wrap(async ({ trip_id }) => tripView(await db.getTrip(DB, trip_id))));

  s.registerTool("create_trip", {
    description: "Create a trip. With dates, one day per date is created, plus 'Places to visit' and 'Restaurants' lists.",
    inputSchema: { name: z.string().min(1), start_date: z.string().optional().describe("YYYY-MM-DD"), end_date: z.string().optional().describe("YYYY-MM-DD"), notes: z.string().optional() },
  }, wrap(async a => tripView(await db.createTrip(DB, a))));

  s.registerTool("update_trip", {
    description: "Rename a trip, change its notes, or change its dates (new dates add days; existing days and their places are kept).",
    inputSchema: { trip_id: z.string(), name: z.string().optional(), notes: z.string().optional(), start_date: z.string().optional(), end_date: z.string().optional() },
  }, wrap(async ({ trip_id, ...f }) => tripView(await db.updateTrip(DB, trip_id, f))));

  s.registerTool("add_day", { description: "Add a day to a trip, optionally with a date and a title like 'Arashiyama day'.", inputSchema: { trip_id: z.string(), date: z.string().optional(), title: z.string().optional() } },
    wrap(async ({ trip_id, ...f }) => tripView(await db.addDay(DB, trip_id, f))));

  s.registerTool("set_day_title", { description: "Give a day a title, e.g. 'Day trip to Nara'.", inputSchema: { day_id: z.string(), title: z.string() } },
    wrap(async ({ day_id, title }) => tripView(await db.updateDay(DB, day_id, { title }))));

  s.registerTool("add_list", { description: "Add a list to a trip, e.g. 'Coffee shops' or 'Maybe'.", inputSchema: { trip_id: z.string(), name: z.string().min(1) } },
    wrap(async ({ trip_id, name }) => tripView(await db.addList(DB, trip_id, name))));

  s.registerTool("search_places", {
    description: "Search OpenStreetMap for places by name or type. Returns name, coordinates, address. Pass near_trip_id to bias results toward a trip's area.",
    inputSchema: { query: z.string().min(1).describe("e.g. 'Kinkaku-ji' or 'ramen Gion Kyoto'"), near_trip_id: z.string().optional(), near_lat: z.number().optional(), near_lng: z.number().optional() },
    annotations: { readOnlyHint: true, openWorldHint: true },
  }, wrap(async ({ query, near_trip_id, near_lat, near_lng }) => {
    let near = near_lat != null && near_lng != null ? { lat: near_lat, lng: near_lng } : undefined;
    if (!near && near_trip_id) near = db.tripCenter(await db.getTrip(DB, near_trip_id));
    return db.searchPlaces(query, near);
  }));

  s.registerTool("add_place", { description: "Add a place to a day or list of a trip.", inputSchema: { trip_id: z.string(), ...target, ...placeFields } },
    wrap(async ({ trip_id, day_id, list_id, position, ...p }) => db.addPlace(DB, trip_id, { day_id, list_id, position }, p)));

  s.registerTool("update_place", {
    description: "Change a place's details: notes, links, time, name, address, category or coordinates. Only the fields you pass change.",
    inputSchema: { place_id: z.string(), ...Object.fromEntries(Object.entries(placeFields).map(([k, v]) => [k, (v as z.ZodType).optional()])) },
  }, wrap(async ({ place_id, ...f }: any) => db.updatePlace(DB, place_id, f)));

  s.registerTool("move_place", { description: "Move a place to another day or list, or reorder it within its current one.", inputSchema: { place_id: z.string(), ...target } },
    wrap(async ({ place_id, ...t }) => db.movePlace(DB, place_id, t)));

  s.registerTool("remove_place", { description: "Remove a place from the trip.", inputSchema: { place_id: z.string() }, annotations: { destructiveHint: true } },
    wrap(async ({ place_id }) => { const p = await db.deletePlace(DB, place_id); return { removed: p.name }; }));

  return s;
}

// Stateless: a fresh server and transport per request, answers as plain JSON.
export const mcpHandler: ExportedHandler<Env> = {
  async fetch(request, env) {
    if (request.method !== "POST") return new Response("Method not allowed", { status: 405, headers: { Allow: "POST" } });
    const server = buildServer(env);
    const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    await server.connect(transport);
    return transport.handleRequest(request);
  },
};
