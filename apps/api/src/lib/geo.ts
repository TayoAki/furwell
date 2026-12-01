import { estimateMatrix, type LatLng, type TravelMatrix } from "@furwell/core";

export interface GeoResult extends LatLng { zip: string | null; label: string }

/** Address lookup and drive times. Mapbox when MAPBOX_TOKEN is set; otherwise straight-line estimates and no geocoding. */
export interface Geo {
  live: boolean;
  geocode(address: string): Promise<GeoResult | null>;
  /** Minutes between every pair of points. */
  matrix(points: LatLng[]): Promise<TravelMatrix>;
}

export const estimateGeo = (lookup: Record<string, GeoResult> = {}): Geo => ({
  live: false,
  async geocode(address) {
    return lookup[address.trim().toLowerCase()] ?? null;
  },
  async matrix(points) {
    return estimateMatrix(points);
  },
});

/** Mapbox Geocoding v6 + Matrix (driving-traffic, up to 25 points per call; larger routes fall back to estimates). */
export function mapboxGeo(token: string, country = "us"): Geo {
  return {
    live: true,
    async geocode(address) {
      const url = `https://api.mapbox.com/search/geocode/v6/forward?q=${encodeURIComponent(address)}&country=${country}&limit=1&access_token=${token}`;
      const res = await fetch(url).catch(() => null);
      if (!res?.ok) return null;
      const f = ((await res.json()) as any).features?.[0];
      if (!f) return null;
      const [lng, lat] = f.geometry.coordinates;
      return { lat, lng, zip: f.properties?.context?.postcode?.name ?? null, label: f.properties?.full_address ?? address };
    },
    async matrix(points) {
      if (points.length < 2) return estimateMatrix(points);
      if (points.length > 25) return estimateMatrix(points);
      const coords = points.map((p) => `${p.lng.toFixed(6)},${p.lat.toFixed(6)}`).join(";");
      const res = await fetch(`https://api.mapbox.com/directions-matrix/v1/mapbox/driving-traffic/${coords}?annotations=duration&access_token=${token}`).catch(() => null);
      if (!res?.ok) return estimateMatrix(points);
      const d = ((await res.json()) as any).durations as (number | null)[][] | undefined;
      if (!d) return estimateMatrix(points);
      const est = estimateMatrix(points);
      return d.map((row, i) => row.map((s, j) => (s == null ? est[i]![j]! : Math.round(s / 60) + (i === j ? 0 : 3))));
    },
  };
}

export const envGeo = (env = process.env): Geo => (env.MAPBOX_TOKEN ? mapboxGeo(env.MAPBOX_TOKEN) : estimateGeo());
