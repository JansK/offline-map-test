import { Hono } from "hono";
import * as db from "./db";
import { checkPassword, clearCookie, hasSession, sessionCookie } from "./session";

export const api = new Hono<{ Bindings: Env }>().basePath("/api");

api.onError((e, c) => {
  if (e instanceof db.NotFound) return c.json({ error: e.message }, 404);
  if (e instanceof db.BadInput) return c.json({ error: e.message }, 400);
  console.error(e);
  return c.json({ error: e.message || "Server error" }, 500);
});

api.post("/login", async c => {
  const { password } = await c.req.json<{ password?: string }>().catch(() => ({ password: "" }));
  if (!(await checkPassword(c.env, String(password ?? "")))) return c.json({ error: "Wrong password" }, 401);
  c.header("Set-Cookie", await sessionCookie(c.env, new URL(c.req.url).protocol === "https:"));
  return c.json({ ok: true });
});
api.post("/logout", c => { c.header("Set-Cookie", clearCookie); return c.json({ ok: true }); });

// Everything below needs a signed-in session.
api.use("*", async (c, next) => {
  if (!(await hasSession(c.env, c.req.raw))) return c.json({ error: "Sign in first" }, 401);
  await next();
});

api.get("/me", c => c.json({ ok: true }));

api.get("/trips", async c => c.json(await db.listTrips(c.env.DB)));
api.post("/trips", async c => {
  const b = await c.req.json<{ name?: string; start_date?: string; end_date?: string }>();
  if (!b.name?.trim()) throw new db.BadInput("Trip needs a name");
  return c.json(await db.createTrip(c.env.DB, { ...b, name: b.name.trim() }));
});
api.get("/trips/:id", async c => c.json(await db.getTrip(c.env.DB, c.req.param("id"))));
api.patch("/trips/:id", async c => c.json(await db.updateTrip(c.env.DB, c.req.param("id"), await c.req.json())));
api.delete("/trips/:id", async c => { await db.deleteTrip(c.env.DB, c.req.param("id")); return c.json({ ok: true }); });

api.post("/trips/:id/days", async c => c.json(await db.addDay(c.env.DB, c.req.param("id"), await c.req.json())));
api.patch("/days/:id", async c => c.json(await db.updateDay(c.env.DB, c.req.param("id"), await c.req.json())));
api.delete("/days/:id", async c => c.json(await db.deleteSection(c.env.DB, "day", c.req.param("id"))));
api.post("/trips/:id/lists", async c => {
  const { name } = await c.req.json<{ name?: string }>();
  if (!name?.trim()) throw new db.BadInput("List needs a name");
  return c.json(await db.addList(c.env.DB, c.req.param("id"), name.trim()));
});
api.delete("/lists/:id", async c => c.json(await db.deleteSection(c.env.DB, "list", c.req.param("id"))));

api.post("/trips/:id/places", async c => {
  const { day_id, list_id, position, ...p } = await c.req.json<any>();
  if (!p.name?.trim()) throw new db.BadInput("Place needs a name");
  return c.json(await db.addPlace(c.env.DB, c.req.param("id"), { day_id, list_id, position }, p));
});
api.patch("/places/:id", async c => c.json(await db.updatePlace(c.env.DB, c.req.param("id"), await c.req.json())));
api.post("/places/:id/move", async c => c.json(await db.movePlace(c.env.DB, c.req.param("id"), await c.req.json())));
api.delete("/places/:id", async c => c.json(await db.deletePlace(c.env.DB, c.req.param("id"))));

api.get("/search", async c => {
  const q = c.req.query("q")?.trim();
  if (!q) return c.json([]);
  const lat = Number(c.req.query("lat")), lng = Number(c.req.query("lng"));
  return c.json(await db.searchPlaces(q, isFinite(lat) && isFinite(lng) && c.req.query("lat") ? { lat, lng } : undefined));
});
