import type { Route } from './model';

// Path maths for the demo simulator: a route's road path with the distance of every point and
// stop from the start, so a bus can be placed at any distance along the route.
export type Track = { points: [number, number][]; along: number[]; stopAt: number[] };

export function buildTrack(route: Pick<Route, 'path' | 'stops'>): Track {
  const points: [number, number][] =
    route.path && route.path.length >= 2 ? route.path : route.stops.map((stop) => [stop.lat, stop.lng]);
  const along = [0];
  for (let index = 1; index < points.length; index++)
    along.push(along[index - 1] + metres(points[index - 1], points[index]));
  // Place each stop at the nearest path point, moving forward only, so stops stay in route order.
  const stopAt: number[] = [];
  let from = 0;
  for (const stop of route.stops) {
    let best = from;
    for (let index = from; index < points.length; index++)
      if (metres(points[index], [stop.lat, stop.lng]) < metres(points[best], [stop.lat, stop.lng])) best = index;
    stopAt.push(along[best]);
    from = best;
  }
  return { points, along, stopAt };
}

export function pointAt(track: Track, distance: number): [number, number] {
  const { points, along } = track;
  if (points.length === 1) return points[0];
  let index = 1;
  while (index < along.length - 1 && along[index] < distance) index++;
  const span = along[index] - along[index - 1] || 1;
  const share = Math.min(1, Math.max(0, (distance - along[index - 1]) / span));
  const [aLat, aLng] = points[index - 1];
  const [bLat, bLng] = points[index];
  return [aLat + (bLat - aLat) * share, aLng + (bLng - aLng) * share];
}

export function metres(a: [number, number], b: [number, number]) {
  const radians = (value: number) => (value * Math.PI) / 180;
  const h =
    Math.sin(radians(b[0] - a[0]) / 2) ** 2 +
    Math.cos(radians(a[0])) * Math.cos(radians(b[0])) * Math.sin(radians(b[1] - a[1]) / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.sqrt(h));
}
