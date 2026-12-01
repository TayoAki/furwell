"use client";
import "leaflet/dist/leaflet.css";
import { useEffect, useRef } from "react";
import { publicConfig } from "@/lib/public-config";

export interface MapRoute { color: string; base?: { lat: number; lng: number } | null; stops: { lat: number; lng: number; label: string; title: string; done?: boolean }[] }
export interface MapCircle { lat: number; lng: number; radiusKm: number; color: string; title: string }


/**
 * Leaflet map: numbered stops joined in route order, the van's base as a square, and service-area circles.
 * Uses Mapbox tiles when a public Mapbox token is set on the API, otherwise OpenStreetMap's (fine for light use).
 */
export function RouteMap({ routes = [], circles = [], points = [], className = "h-[420px]" }: { routes?: MapRoute[]; circles?: MapCircle[]; points?: { lat: number; lng: number; title: string }[]; className?: string }) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<any>(null);
  const layer = useRef<any>(null);
  const L = useRef<any>(null);

  useEffect(() => {
    let dead = false;
    (async () => {
      const mod = (await import("leaflet")).default;
      const TOKEN = (await publicConfig()).mapboxToken;
      if (dead || !el.current || map.current) return;
      L.current = mod;
      map.current = mod.map(el.current, { scrollWheelZoom: false }).setView([39.5, -98.35], 4);
      if (TOKEN) mod.tileLayer(`https://api.mapbox.com/styles/v1/mapbox/streets-v12/tiles/{z}/{x}/{y}?access_token=${TOKEN}`, { tileSize: 512, zoomOffset: -1, attribution: "© Mapbox © OpenStreetMap" }).addTo(map.current);
      else mod.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, attribution: "© OpenStreetMap contributors" }).addTo(map.current);
      layer.current = mod.layerGroup().addTo(map.current);
      draw();
    })();
    return () => { dead = true; map.current?.remove(); map.current = null; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function draw() {
    const mod = L.current;
    if (!mod || !layer.current) return;
    layer.current.clearLayers();
    const bounds: [number, number][] = [];
    for (const c of circles) {
      mod.circle([c.lat, c.lng], { radius: c.radiusKm * 1000, color: c.color, weight: 2, fillOpacity: 0.08 }).bindTooltip(c.title).addTo(layer.current);
      bounds.push([c.lat, c.lng]);
    }
    for (const p of points) {
      mod.circleMarker([p.lat, p.lng], { radius: 6, color: "#111", weight: 2, fillColor: "#fff", fillOpacity: 1 }).bindTooltip(p.title).addTo(layer.current);
      bounds.push([p.lat, p.lng]);
    }
    for (const r of routes) {
      const line: [number, number][] = [];
      if (r.base) {
        line.push([r.base.lat, r.base.lng]);
        mod.marker([r.base.lat, r.base.lng], { icon: mod.divIcon({ className: "", html: `<div style="width:18px;height:18px;border-radius:4px;background:${r.color};border:2px solid #fff;box-shadow:0 1px 3px #0005"></div>`, iconSize: [18, 18], iconAnchor: [9, 9] }) }).bindTooltip("Start / end").addTo(layer.current);
      }
      for (const s of r.stops) {
        line.push([s.lat, s.lng]);
        mod.marker([s.lat, s.lng], {
          icon: mod.divIcon({ className: "", html: `<div style="width:26px;height:26px;border-radius:13px;background:${s.done ? "#9ca3af" : r.color};color:#fff;font:600 12px/26px Inter,sans-serif;text-align:center;border:2px solid #fff;box-shadow:0 1px 3px #0005">${s.label}</div>`, iconSize: [26, 26], iconAnchor: [13, 13] }),
        }).bindTooltip(s.title).addTo(layer.current);
      }
      if (r.base && r.stops.length) line.push([r.base.lat, r.base.lng]);
      if (line.length > 1) mod.polyline(line, { color: r.color, weight: 3, opacity: 0.8, dashArray: "6 6" }).addTo(layer.current);
      bounds.push(...line);
    }
    if (bounds.length === 1) map.current.setView(bounds[0], 13);
    else if (bounds.length > 1) map.current.fitBounds(bounds, { padding: [30, 30], maxZoom: 14 });
  }
  useEffect(draw); // redraw when props change

  return <div ref={el} className={`${className} w-full overflow-hidden rounded-xl border border-line`} />;
}
