import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, dayColor, fmtDate, type Place, type SearchHit, type TripDetail } from "./api";
import { MapView } from "./MapView";
import { fmtLeg, route, type Mode, type Route } from "./routing";

type Section = { kind: "day" | "list"; id: string; label: string; sub: string; color: string; index: number };

export function TripPage({ tripId, onBack, onError }: { tripId: string; onBack: () => void; onError: (e: unknown) => void }) {
  const [detail, setDetail] = useState<TripDetail | null>(null);
  const [focus, setFocus] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [mode, setMode] = useState<Mode>(() => (localStorage.getItem("travelMode") as Mode) || "foot");
  const [routes, setRoutes] = useState<Record<string, Route>>({});

  const reload = useCallback(() => api.trip(tripId).then(setDetail).catch(onError), [tripId, onError]);
  useEffect(() => { reload(); }, [reload]);
  const act = useCallback(async (fn: () => Promise<unknown>) => { try { await fn(); } catch (e) { onError(e); } await reload(); }, [reload, onError]);

  // Travel times and route lines for each day.
  useEffect(() => {
    if (!detail) return;
    localStorage.setItem("travelMode", mode);
    let live = true;
    Promise.all(detail.days.map(async d => {
      const pts = detail.places.filter(p => p.day_id === d.id && p.lat != null).map(p => [p.lng!, p.lat!] as [number, number]);
      return [d.id, await route(pts, mode)] as const;
    })).then(rs => { if (live) setRoutes(Object.fromEntries(rs)); });
    return () => { live = false; };
  }, [detail, mode]);

  const sections: Section[] = useMemo(() => !detail ? [] : [
    ...detail.days.map((d, i) => ({ kind: "day" as const, id: d.id, index: i, color: dayColor(i), label: `Day ${i + 1}`, sub: [fmtDate(d.date), d.title].filter(Boolean).join(" · ") })),
    ...detail.lists.map((l, i) => ({ kind: "list" as const, id: l.id, index: i, color: "#6b7685", label: l.name, sub: "" })),
  ], [detail]);

  const center = useMemo(() => {
    const pts = detail?.places.filter(p => p.lat != null) ?? [];
    return pts.length ? { lat: pts.reduce((s, p) => s + p.lat!, 0) / pts.length, lng: pts.reduce((s, p) => s + p.lng!, 0) / pts.length } : undefined;
  }, [detail]);

  const selectFromMap = useCallback((id: string) => {
    setSelected(id);
    document.getElementById("place-" + id)?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, []);

  if (!detail) return <div className="loading">Loading trip…</div>;
  const { trip } = detail;

  return (
    <div className="trip">
      <div className="trip-map"><MapView detail={detail} routes={routes} focus={focus} selected={selected} onSelect={selectFromMap} /></div>
      <div className="trip-body">
        <header className="trip-head">
          <button className="link" onClick={onBack}>← All trips</button>
          <EditableText className="trip-name" value={trip.name} onSave={name => act(() => api.updateTrip(trip.id, { name }))} />
          <div className="muted">{trip.start_date ? `${fmtDate(trip.start_date, { month: "short", day: "numeric" })} – ${fmtDate(trip.end_date, { month: "short", day: "numeric", year: "numeric" })}` : "No dates yet"} · {detail.places.length} places</div>
        </header>

        <nav className="chips" aria-label="Show on map">
          <button className={!focus ? "chip on" : "chip"} onClick={() => setFocus(null)}>Everything</button>
          {sections.map(s => (
            <button key={s.id} className={focus === s.id ? "chip on" : "chip"} style={{ "--c": s.color } as React.CSSProperties}
              onClick={() => { setFocus(focus === s.id ? null : s.id); document.getElementById("sec-" + s.id)?.scrollIntoView({ behavior: "smooth", block: "start" }); }}>
              {s.label}
            </button>
          ))}
        </nav>

        <div className="mode">
          Travel times:
          <button className={mode === "foot" ? "seg on" : "seg"} onClick={() => setMode("foot")}>Walking</button>
          <button className={mode === "car" ? "seg on" : "seg"} onClick={() => setMode("car")}>Driving</button>
        </div>

        {sections.map(s => {
          const places = detail.places.filter(p => (s.kind === "day" ? p.day_id : p.list_id) === s.id);
          const legs = s.kind === "day" ? routes[s.id]?.legs : undefined;
          const located = places.filter(p => p.lat != null).map(p => p.id);
          return (
            <section key={s.id} id={"sec-" + s.id} className="section" style={{ "--c": s.color } as React.CSSProperties}>
              <div className="sec-head">
                <h2>{s.label}</h2>
                {s.kind === "day"
                  ? <span className="muted">{fmtDate(detail.days[s.index].date)}</span>
                  : null}
                <button className="icon" title={`Delete ${s.label}`} aria-label={`Delete ${s.label}`}
                  onClick={() => confirmDelete(`Delete ${s.label} and its ${places.length} places?`) && act(() => s.kind === "day" ? api.deleteDay(s.id) : api.deleteList(s.id))}>×</button>
              </div>
              {s.kind === "day" && (
                <EditableText className="day-title" placeholder="Add a title, e.g. Arashiyama day" value={detail.days[s.index].title}
                  onSave={title => act(() => api.updateDay(s.id, { title }))} />
              )}
              {places.length === 0 && <p className="empty">{s.kind === "day" ? "Nothing planned yet." : "No places yet."}</p>}
              <ol className="places">
                {places.map((p, i) => {
                  const li = located.indexOf(p.id);
                  const leg = legs && li > 0 && li === located.indexOf(places[i - 1]?.id) + 1 ? legs[li - 1] : undefined;
                  return (
                    <li key={p.id}>
                      {leg && <div className="leg">{fmtLeg(leg, mode)}</div>}
                      <PlaceCard place={p} number={s.kind === "day" ? i + 1 : null} sections={sections} open={selected === p.id}
                        onToggle={() => setSelected(selected === p.id ? null : p.id)}
                        canUp={i > 0} canDown={i < places.length - 1}
                        onMove={(to, position) => act(() => api.movePlace(p.id, { ...(to.kind === "day" ? { day_id: to.id } : { list_id: to.id }), position }))}
                        onReorder={d => act(() => api.movePlace(p.id, { ...(s.kind === "day" ? { day_id: s.id } : { list_id: s.id }), position: i + d }))}
                        onSave={f => act(() => api.updatePlace(p.id, f))}
                        onDelete={() => act(() => api.deletePlace(p.id))} />
                    </li>
                  );
                })}
              </ol>
              <AddPlace near={center} onAdd={hit => act(() => api.addPlace(trip.id, { ...hit, ...(s.kind === "day" ? { day_id: s.id } : { list_id: s.id }) }))} />
            </section>
          );
        })}

        <div className="foot-actions">
          <button onClick={() => act(() => api.addDay(trip.id))}>Add a day</button>
          <button onClick={() => { const n = window.prompt("Name of the new list"); if (n?.trim()) act(() => api.addList(trip.id, n.trim())); }}>Add a list</button>
          <button className="danger" onClick={() => confirmDelete(`Delete the whole trip "${trip.name}"?`) && api.deleteTrip(trip.id).then(onBack, onError)}>Delete trip</button>
        </div>
        <p className="credit">Maps © OpenStreetMap contributors · OpenFreeMap. Travel times: OSRM, estimates marked “about”.</p>
      </div>
    </div>
  );
}

const confirmDelete = (msg: string) => window.confirm(msg);

function PlaceCard({ place: p, number, sections, open, onToggle, canUp, canDown, onMove, onReorder, onSave, onDelete }: {
  place: Place; number: number | null; sections: Section[]; open: boolean; onToggle: () => void;
  canUp: boolean; canDown: boolean; onMove: (to: Section, position?: number) => void; onReorder: (d: number) => void;
  onSave: (f: Partial<Place>) => void; onDelete: () => void;
}) {
  const [notes, setNotes] = useState(p.notes);
  const [link, setLink] = useState("");
  useEffect(() => setNotes(p.notes), [p.notes]);
  const here = sections.find(s => s.id === (p.day_id ?? p.list_id));
  return (
    <article id={"place-" + p.id} className={"card" + (open ? " open" : "")}>
      <button className="card-top" onClick={onToggle} aria-expanded={open}>
        <span className={number ? "num" : "num idea"}>{number ?? ""}</span>
        <span className="card-main">
          <span className="card-name">{p.name}</span>
          <span className="card-sub">{[p.time, p.category.replace(/_/g, " "), p.address].filter(Boolean).join(" · ") || (p.lat == null ? "No location" : "")}</span>
          {!open && p.notes && <span className="card-note">{p.notes}</span>}
        </span>
      </button>
      {open && (
        <div className="card-edit">
          <label>Time <input key={p.time} defaultValue={p.time} placeholder="e.g. 09:30 or Morning" onBlur={e => e.target.value.trim() !== p.time && onSave({ time: e.target.value.trim() })} /></label>
          <label>Notes <textarea rows={3} value={notes} placeholder="What to see, what to order, booking details…" onChange={e => setNotes(e.target.value)} onBlur={() => notes !== p.notes && onSave({ notes })} /></label>
          <div className="links">
            {p.links.map((l, i) => (
              <div key={i} className="link-row">
                <a href={l} target="_blank" rel="noreferrer">{l.replace(/^https?:\/\/(www\.)?/, "")}</a>
                <button className="icon" aria-label="Remove link" onClick={() => onSave({ links: p.links.filter((_, j) => j !== i) })}>×</button>
              </div>
            ))}
            <form className="link-add" onSubmit={e => { e.preventDefault(); const v = link.trim(); if (v) { onSave({ links: [...p.links, /^https?:/.test(v) ? v : "https://" + v] }); setLink(""); } }}>
              <input value={link} onChange={e => setLink(e.target.value)} placeholder="Add a link" inputMode="url" />
              <button disabled={!link.trim()}>Add</button>
            </form>
          </div>
          <div className="row">
            <button disabled={!canUp} onClick={() => onReorder(-1)} aria-label="Move up">↑</button>
            <button disabled={!canDown} onClick={() => onReorder(1)} aria-label="Move down">↓</button>
            <select value={here?.id ?? ""} aria-label="Move to" onChange={e => { const to = sections.find(s => s.id === e.target.value); if (to) onMove(to); }}>
              {sections.map(s => <option key={s.id} value={s.id}>{s.kind === "day" ? `${s.label}${s.sub ? " · " + s.sub : ""}` : s.label}</option>)}
            </select>
            {p.lat != null && <a className="btn" href={`https://www.google.com/maps/search/?api=1&query=${p.lat},${p.lng}`} target="_blank" rel="noreferrer">Directions</a>}
            <button className="danger" onClick={onDelete}>Remove</button>
          </div>
        </div>
      )}
    </article>
  );
}

function AddPlace({ near, onAdd }: { near?: { lat: number; lng: number }; onAdd: (hit: Partial<SearchHit> & { name: string }) => void }) {
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [state, setState] = useState<"idle" | "busy" | "error">("idle");
  const seq = useRef(0);
  useEffect(() => {
    const term = q.trim();
    if (term.length < 2) { setHits([]); setState("idle"); return; }
    const n = ++seq.current;
    setState("busy");
    const t = setTimeout(() => api.search(term, near).then(h => { if (n === seq.current) { setHits(h); setState("idle"); } }, () => n === seq.current && setState("error")), 350);
    return () => clearTimeout(t);
  }, [q, near]);
  const add = (h: Partial<SearchHit> & { name: string }) => { onAdd(h); setQ(""); setHits([]); };
  return (
    <div className="add">
      <input value={q} onChange={e => setQ(e.target.value)} placeholder="+ Add a place" aria-label="Add a place" />
      {q.trim().length >= 2 && (
        <ul className="hits">
          {state === "busy" && !hits.length && <li className="muted">Searching…</li>}
          {state === "error" && <li className="muted">Search isn't reachable right now.</li>}
          {hits.map(h => (
            <li key={h.osm + h.lat}><button onClick={() => add(h)}><b>{h.name}</b><span>{[h.category.replace(/_/g, " "), h.address].filter(Boolean).join(" · ")}</span></button></li>
          ))}
          <li><button onClick={() => add({ name: q.trim() })}><b>Add “{q.trim()}”</b><span>without a location</span></button></li>
        </ul>
      )}
    </div>
  );
}

function EditableText({ value, onSave, className, placeholder }: { value: string; onSave: (v: string) => void; className?: string; placeholder?: string }) {
  const [v, setV] = useState(value);
  useEffect(() => setV(value), [value]);
  return <input className={"inline " + (className ?? "")} value={v} placeholder={placeholder} aria-label={placeholder ?? "Edit"}
    onChange={e => setV(e.target.value)} onBlur={() => v.trim() !== value && (v.trim() || placeholder) && onSave(v.trim())}
    onKeyDown={e => e.key === "Enter" && (e.target as HTMLInputElement).blur()} />;
}
