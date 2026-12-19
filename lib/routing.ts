import type { Point } from './model';
import type { serviceClient } from './server';

// Routing integration for road-following route geometry and traffic-aware ETAs.
// ROUTING_PROVIDER: google (Routes API, live traffic), mapbox (driving-traffic), osrm (no traffic).
// Without a provider, ETAs fall back to a straight-line estimate and routes draw as straight lines.

type Provider = 'google' | 'mapbox' | 'osrm';
type Admin = NonNullable<ReturnType<typeof serviceClient>>;
export type PathPoint = [number, number];

const maxWaypoints = 25;

function provider(): Provider | null {
  const name = process.env.ROUTING_PROVIDER?.trim().toLowerCase();
  if (name === 'osrm') return 'osrm';
  if ((name === 'google' || name === 'mapbox') && process.env.ROUTING_API_KEY?.trim()) return name;
  return null;
}

export function routingConfigured() {
  return provider() !== null;
}

async function fetchJson(url: string, init?: RequestInit) {
  const response = await fetch(url, { ...init, signal: AbortSignal.timeout(8000), cache: 'no-store' });
  if (!response.ok) throw new Error(`Routing provider returned ${response.status}`);
  return response.json();
}

// Google encoded polyline (precision 5) to [lat, lng] pairs.
export function decodePolyline(encoded: string): PathPoint[] {
  const points: PathPoint[] = [];
  let index = 0;
  let lat = 0;
  let lng = 0;
  while (index < encoded.length) {
    for (const axis of [0, 1]) {
      let result = 0;
      let shift = 0;
      let byte: number;
      do {
        byte = encoded.charCodeAt(index++) - 63;
        result |= (byte & 0x1f) << shift;
        shift += 5;
      } while (byte >= 0x20 && index < encoded.length);
      const delta = result & 1 ? ~(result >> 1) : result >> 1;
      if (axis === 0) lat += delta;
      else lng += delta;
    }
    points.push([lat / 1e5, lng / 1e5]);
  }
  return points;
}

async function leg(points: Point[], traffic: boolean): Promise<{ seconds: number; path: PathPoint[] }> {
  const kind = provider();
  if (kind === 'google') {
    const location = (point: Point) => ({ location: { latLng: { latitude: point.lat, longitude: point.lng } } });
    const body = await fetchJson('https://routes.googleapis.com/directions/v2:computeRoutes', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Goog-Api-Key': process.env.ROUTING_API_KEY!.trim(),
        'X-Goog-FieldMask': 'routes.duration,routes.polyline.encodedPolyline',
      },
      body: JSON.stringify({
        origin: location(points[0]),
        destination: location(points[points.length - 1]),
        intermediates: points.slice(1, -1).map(location),
        travelMode: 'DRIVE',
        routingPreference: traffic ? 'TRAFFIC_AWARE' : 'TRAFFIC_UNAWARE',
      }),
    });
    const route = body.routes?.[0];
    if (!route) throw new Error('No route found');
    return {
      seconds: Number.parseFloat(String(route.duration ?? '0').replace('s', '')),
      path: route.polyline?.encodedPolyline ? decodePolyline(route.polyline.encodedPolyline) : [],
    };
  }
  const coordinates = points.map((point) => `${point.lng.toFixed(6)},${point.lat.toFixed(6)}`).join(';');
  const url =
    kind === 'mapbox'
      ? `https://api.mapbox.com/directions/v5/mapbox/${traffic ? 'driving-traffic' : 'driving'}/${coordinates}` +
        `?geometries=geojson&overview=full&access_token=${encodeURIComponent(process.env.ROUTING_API_KEY!.trim())}`
      : `${(process.env.ROUTING_BASE_URL?.trim() || 'https://router.project-osrm.org').replace(/\/$/, '')}` +
        `/route/v1/driving/${coordinates}?geometries=geojson&overview=full`;
  const body = await fetchJson(url);
  const route = body.routes?.[0];
  if (!route) throw new Error('No route found');
  return {
    seconds: Number(route.duration ?? 0),
    path: (route.geometry?.coordinates ?? []).map(([lng, lat]: [number, number]) => [lat, lng] as PathPoint),
  };
}

/** Road-following geometry through every stop in order, or null when no provider is configured. */
export async function routePath(stops: Point[]): Promise<PathPoint[] | null> {
  if (!provider() || stops.length < 2) return null;
  const path: PathPoint[] = [];
  for (let start = 0; start < stops.length - 1; start += maxWaypoints - 1) {
    const segment = stops.slice(start, start + maxWaypoints);
    const result = await leg(segment, false);
    path.push(...(path.length ? result.path.slice(1) : result.path));
  }
  // Keep stored geometry compact: drop near-duplicate points and round to ~1 m.
  const compact: PathPoint[] = [];
  for (const [lat, lng] of path) {
    const last = compact[compact.length - 1];
    if (!last || Math.abs(last[0] - lat) > 0.00002 || Math.abs(last[1] - lng) > 0.00002)
      compact.push([Number(lat.toFixed(5)), Number(lng.toFixed(5))]);
  }
  return compact.length >= 2 ? compact.slice(0, 5000) : null;
}

function straightLineMinutes(from: Point, to: Point) {
  const radians = (value: number) => (value * Math.PI) / 180;
  const a =
    Math.sin(radians(to.lat - from.lat) / 2) ** 2 +
    Math.cos(radians(from.lat)) * Math.cos(radians(to.lat)) * Math.sin(radians(to.lng - from.lng) / 2) ** 2;
  const metres = 2 * 6371000 * Math.asin(Math.sqrt(a));
  // Road distance is typically ~1.4x straight-line; assume 20 km/h average urban bus speed.
  return Math.round((metres * 1.4) / ((20 * 1000) / 60));
}

/** Minutes from the vehicle to the next stop, using live traffic where the provider supports it. */
export async function etaMinutes(from: Point, to: Point): Promise<number> {
  if (!provider()) return straightLineMinutes(from, to);
  try {
    return Math.round((await leg([from, to], true)).seconds / 60);
  } catch {
    return straightLineMinutes(from, to);
  }
}

/**
 * Refreshes a running trip's ETA to its next stop after a new position. Throttled by
 * ETA_REFRESH_SECONDS (default 60) to limit provider usage. Gateway-reported ETAs count as fresh.
 */
export async function refreshTripEta(admin: Admin, tripId: string) {
  const trip = await admin
    .from('trips')
    .select('id,status,next_stop_id,eta_updated_at')
    .eq('id', tripId)
    .maybeSingle();
  if (trip.error || !trip.data || trip.data.status !== 'running' || !trip.data.next_stop_id) return;
  const interval = Math.max(15, Number(process.env.ETA_REFRESH_SECONDS) || 60) * 1000;
  if (trip.data.eta_updated_at && Date.now() - Date.parse(trip.data.eta_updated_at) < interval) return;
  const [position, stop] = await Promise.all([
    admin.from('trip_positions').select('lat,lng').eq('trip_id', tripId).maybeSingle(),
    admin.from('route_stops').select('lat,lng').eq('id', trip.data.next_stop_id).maybeSingle(),
  ]);
  if (!position.data || !stop.data) return;
  const minutes = Math.min(240, Math.max(0, await etaMinutes(position.data, stop.data)));
  await admin.rpc('record_eta', {
    target_trip: tripId,
    reported_stop: trip.data.next_stop_id,
    minutes,
  });
}
