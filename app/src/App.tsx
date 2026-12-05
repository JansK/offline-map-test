import { useCallback, useEffect, useState } from "react";
import { api, fmtDate, SignedOut, type Trip } from "./api";
import { TripPage } from "./TripPage";

const tripIdFromPath = () => location.pathname.match(/^\/trip\/([\w-]+)/)?.[1] ?? null;

export function App() {
  const [auth, setAuth] = useState<"checking" | "in" | "out">("checking");
  const [tripId, setTripId] = useState(tripIdFromPath);
  const [error, setError] = useState("");

  useEffect(() => { api.me().then(() => setAuth("in"), () => setAuth("out")); }, []);
  useEffect(() => { const f = () => setTripId(tripIdFromPath()); addEventListener("popstate", f); return () => removeEventListener("popstate", f); }, []);

  const go = useCallback((id: string | null) => { history.pushState(null, "", id ? `/trip/${id}` : "/"); setTripId(id); scrollTo(0, 0); }, []);
  const onError = useCallback((e: unknown) => {
    if (e instanceof SignedOut) setAuth("out");
    else { setError(e instanceof Error ? e.message : String(e)); setTimeout(() => setError(""), 5000); }
  }, []);

  if (auth === "checking") return <div className="loading">Loading…</div>;
  if (auth === "out") return <Login onIn={() => setAuth("in")} />;
  return (
    <>
      {tripId ? <TripPage tripId={tripId} onBack={() => go(null)} onError={onError} /> : <Trips open={go} onError={onError} />}
      {error && <div className="toast" role="alert">{error}</div>}
    </>
  );
}

function Login({ onIn }: { onIn: () => void }) {
  const [pw, setPw] = useState("");
  const [err, setErr] = useState("");
  return (
    <main className="center">
      <form className="panel" onSubmit={async e => { e.preventDefault(); setErr(""); try { await api.login(pw); onIn(); } catch (x) { setErr((x as Error).message); } }}>
        <h1>Trips</h1>
        <p className="muted">Your personal trip planner.</p>
        <input type="password" value={pw} onChange={e => setPw(e.target.value)} placeholder="Password" autoComplete="current-password" autoFocus required />
        {err && <p className="err">{err}</p>}
        <button className="primary">Sign in</button>
      </form>
    </main>
  );
}

function Trips({ open, onError }: { open: (id: string) => void; onError: (e: unknown) => void }) {
  const [trips, setTrips] = useState<Trip[] | null>(null);
  const [name, setName] = useState("");
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  useEffect(() => { api.trips().then(setTrips).catch(onError); }, [onError]);
  return (
    <main className="trips">
      <header className="row between">
        <h1>Trips</h1>
        <button className="link" onClick={() => api.logout().finally(() => location.reload())}>Sign out</button>
      </header>
      <form className="panel new-trip" onSubmit={async e => {
        e.preventDefault();
        try { const t = await api.createTrip({ name: name.trim(), start_date: start || undefined, end_date: end || start || undefined }); open(t.trip.id); }
        catch (x) { onError(x); }
      }}>
        <h2>New trip</h2>
        <input value={name} onChange={e => setName(e.target.value)} placeholder="Where to? e.g. Japan" required />
        <div className="row">
          <label>Start <input type="date" value={start} onChange={e => setStart(e.target.value)} /></label>
          <label>End <input type="date" value={end} min={start || undefined} onChange={e => setEnd(e.target.value)} /></label>
        </div>
        <button className="primary" disabled={!name.trim()}>Create trip</button>
      </form>
      {trips === null ? <p className="muted">Loading…</p> : trips.length === 0 ? <p className="muted">No trips yet. Create one above, or ask Claude to.</p> : (
        <ul className="trip-list">
          {trips.map(t => (
            <li key={t.id}><button onClick={() => open(t.id)}>
              <b>{t.name}</b>
              <span className="muted">{t.start_date ? `${fmtDate(t.start_date, { month: "short", day: "numeric", year: "numeric" })}${t.end_date && t.end_date !== t.start_date ? " – " + fmtDate(t.end_date, { month: "short", day: "numeric" }) : ""}` : "No dates"} · {t.place_count ?? 0} places</span>
            </button></li>
          ))}
        </ul>
      )}
    </main>
  );
}
