import { useEffect, useRef, useState } from "react";
import * as maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
// Bundle MapLibre's web worker (and the code it shares) as its own file.
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url";

maplibregl.setWorkerUrl(workerUrl);
import { dayColor, type TripDetail } from "./api";
import type { Route } from "./routing";

const STYLE = "https://tiles.openfreemap.org/styles/liberty";

type Props = {
  detail: TripDetail;
  routes: Record<string, Route>;     // day_id -> route
  focus: string | null;              // day or list id, or null for everything
  selected: string | null;           // place id
  onSelect: (placeId: string) => void;
};

export function MapView({ detail, routes, focus, selected, onSelect }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<maplibregl.Map | null>(null);
  const markers = useRef<maplibregl.Marker[]>([]);
  const [loaded, setLoaded] = useState(false);
  const lastFit = useRef("");

  useEffect(() => {
    const m = new maplibregl.Map({ container: box.current!, style: STYLE, center: [0, 20], zoom: 1, attributionControl: { compact: true } });
    m.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
    m.on("load", () => {
      m.addSource("routes", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
      m.addLayer({ id: "routes", type: "line", source: "routes", layout: { "line-join": "round", "line-cap": "round" },
        paint: { "line-color": ["get", "color"], "line-width": 4, "line-opacity": ["get", "opacity"] } });
      setLoaded(true);
    });
    map.current = m;
    return () => { m.remove(); map.current = null; setLoaded(false); };
  }, []);

  useEffect(() => {
    const m = map.current;
    if (!m) return;
    const draw = () => {
      markers.current.forEach(mk => mk.remove());
      markers.current = [];
      const dayIndex = new Map(detail.days.map((d, i) => [d.id, i]));
      const shown = detail.places.filter(p => p.lat != null && p.lng != null);
      for (const p of shown) {
        const di = p.day_id ? dayIndex.get(p.day_id)! : -1;
        const inFocus = !focus || p.day_id === focus || p.list_id === focus;
        const el = document.createElement("button");
        el.type = "button";
        el.className = "pin" + (di < 0 ? " idea" : "") + (p.id === selected ? " sel" : "") + (inFocus ? "" : " dim");
        el.style.setProperty("--c", di < 0 ? "#6b7685" : dayColor(di));
        el.textContent = di < 0 ? "" : String(p.position + 1);
        el.title = p.name;
        el.setAttribute("aria-label", p.name);
        el.onclick = e => { e.stopPropagation(); onSelect(p.id); };
        markers.current.push(new maplibregl.Marker({ element: el }).setLngLat([p.lng!, p.lat!]).addTo(m));
      }
      if (loaded) {
        const features = detail.days.flatMap((d, i) => {
          const r = routes[d.id];
          if (!r || r.line.length < 2) return [];
          return [{ type: "Feature" as const, properties: { color: dayColor(i), opacity: !focus || focus === d.id ? 0.85 : 0.15 }, geometry: { type: "LineString" as const, coordinates: r.line } }];
        });
        (m.getSource("routes") as maplibregl.GeoJSONSource | undefined)?.setData({ type: "FeatureCollection", features });
      }
      // Fit to the focused section when the focus or the set of places changes.
      const fitSet = shown.filter(p => !focus || p.day_id === focus || p.list_id === focus);
      const key = (focus ?? "all") + fitSet.map(p => p.id).join();
      if (fitSet.length && key !== lastFit.current) {
        lastFit.current = key;
        const b = new maplibregl.LngLatBounds();
        fitSet.forEach(p => b.extend([p.lng!, p.lat!]));
        m.fitBounds(b, { padding: 56, maxZoom: 15, duration: lastFit.current ? 600 : 0 });
      }
    };
    draw();
  }, [detail, routes, focus, selected, onSelect, loaded]);

  useEffect(() => {
    const p = detail.places.find(x => x.id === selected);
    if (p?.lat != null && p.lng != null) map.current?.easeTo({ center: [p.lng, p.lat], duration: 500 });
  }, [selected]); // eslint-disable-line react-hooks/exhaustive-deps

  return <div ref={box} className="map" />;
}
