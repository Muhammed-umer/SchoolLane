import { stopPassed, type Point, type Position, type Route, type Trip } from './model';

// Arrival times, calculated from kilometres and average speed.
//
// Kilometres: measured along the route's road line (route.path). A route without a road line
// uses the straight line between stops times 1.4, a usual road-to-straight-line ratio.
//
// Average speed: the route's length divided by the journey time management entered for it (the
// reference). Without a journey time, a city school bus average of 20 km/h is assumed.
//
// Planned time of a stop = its kilometres from the first stop / average speed, after departure.
// A stop can have its own minutes set by management; stops between known times are spread by
// kilometres, so each stretch of the route keeps its own average speed.
//
// Live time (trip running) = kilometres the bus still has to drive to the stop, from its GPS
// position, at the average speed of the stretch ahead. Delay = live arrival minus planned.

const roadFactor = 1.4;
export const defaultSpeedKmh = 20;
// Further than this from the road line, the bus position is measured in a straight line.
const offRouteMetres = 400;

function metres(a: Point, b: Point) {
  const radians = (value: number) => (value * Math.PI) / 180;
  const h =
    Math.sin(radians(b.lat - a.lat) / 2) ** 2 +
    Math.cos(radians(a.lat)) * Math.cos(radians(b.lat)) * Math.sin(radians(b.lng - a.lng) / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.sqrt(h));
}

type RouteInput = Pick<Route, 'stops' | 'journey_minutes'> & Partial<Pick<Route, 'path'>>;
type Geometry = {
  stops: Route['stops'];
  /** Kilometres from the first stop to each stop, in stop order. */
  km: number[];
  /** Road line points with kilometres along it, or null for straight lines. */
  line: { point: Point; km: number }[] | null;
  /** Index on the road line nearest each stop. */
  at: number[];
};

const geometryCache = new WeakMap<object, Geometry>();

function geometry(route: RouteInput): Geometry {
  const cached = geometryCache.get(route);
  if (cached) return cached;
  const stops = [...route.stops].sort((a, b) => a.sequence - b.sequence);
  let line: Geometry['line'] = null;
  const at: number[] = [];
  const km: number[] = [];
  if (route.path && route.path.length >= 2 && stops.length >= 2) {
    line = [];
    let total = 0;
    route.path.forEach(([lat, lng], index) => {
      if (index) total += metres({ lat: route.path![index - 1][0], lng: route.path![index - 1][1] }, { lat, lng }) / 1000;
      line!.push({ point: { lat, lng }, km: total });
    });
    // Each stop sits at the nearest line point after the previous stop, so stops stay in order.
    let from = 0;
    for (const stop of stops) {
      let best = from;
      for (let index = from; index < line.length; index++)
        if (metres(line[index].point, stop) < metres(line[best].point, stop)) best = index;
      at.push(best);
      km.push(line[best].km);
      from = best;
    }
  } else {
    stops.forEach((stop, index) =>
      km.push(index ? km[index - 1] + (metres(stops[index - 1], stop) * roadFactor) / 1000 : 0),
    );
  }
  const result = { stops, km, line, at };
  geometryCache.set(route, result);
  return result;
}

/** Route length in kilometres, first stop to last. */
export function routeKm(route: RouteInput) {
  const { km } = geometry(route);
  return km.length ? km[km.length - 1] : 0;
}

/** Average speed in km/h: route length over the journey time, else the default. */
export function averageSpeed(route: RouteInput) {
  const length = routeKm(route);
  if (!route.journey_minutes || length <= 0) return defaultSpeedKmh;
  return Math.min(80, Math.max(5, length / (route.journey_minutes / 60)));
}

// Minutes after departure at each stop, in stop order.
function stopMinutes(route: RouteInput) {
  const { stops, km } = geometry(route);
  const speed = averageSpeed(route);
  const known = stops.map((stop, index) =>
    stop.planned_minutes != null ? stop.planned_minutes : index === 0 ? 0 : null,
  );
  // The last stop: the journey time if set, else its kilometres at the average speed.
  const lastIndex = stops.length - 1;
  if (lastIndex > 0 && known[lastIndex] == null && route.journey_minutes) known[lastIndex] = route.journey_minutes;
  const values: number[] = [];
  let previous = 0;
  for (let index = 0; index < stops.length; index++) {
    let value = known[index];
    if (value == null) {
      let before = index - 1;
      while (known[before] == null) before--;
      const after = known.findIndex((item, at) => at > index && item != null);
      const start = known[before]!;
      if (after < 0) value = start + ((km[index] - km[before]) / speed) * 60;
      else {
        const span = km[after] - km[before];
        const share = span > 0 ? (km[index] - km[before]) / span : (index - before) / (after - before);
        value = start + share * (known[after]! - start);
      }
    }
    // Never earlier than the stop before it.
    previous = Math.max(previous, value);
    values.push(previous);
  }
  return values;
}

/** Minutes after departure for every stop on the route, by stop id. */
export function plannedMinutes(route: RouteInput): Map<string, number> {
  const { stops } = geometry(route);
  const values = stopMinutes(route);
  return new Map(stops.map((stop, index) => [stop.id, Math.round(values[index])]));
}

// Kilometres along the route where the bus is, between the stop before `next` and `next`.
function busKm(route: RouteInput, position: Point, next: number) {
  const { km, line, at, stops } = geometry(route);
  const previous = Math.max(0, next - 1);
  if (line) {
    let best = at[previous];
    for (let index = at[previous]; index <= at[next]; index++)
      if (metres(line[index].point, position) < metres(line[best].point, position)) best = index;
    if (metres(line[best].point, position) <= offRouteMetres) return line[best].km;
  }
  const back = (metres(position, stops[next]) * roadFactor) / 1000;
  return Math.min(km[next], Math.max(km[previous], km[next] - back));
}

/** "07:30:00" + 12 -> "07:42". */
export function addClock(time: string, minutes: number) {
  const [hours, mins] = time.split(':').map(Number);
  const total = (((hours * 60 + mins + Math.round(minutes)) % 1440) + 1440) % 1440;
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

const clockOf = (timestamp: number) => {
  const date = new Date(timestamp);
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
};

export type StopEta = {
  /** Planned arrival "HH:MM" from the departure time and route timing. */
  planned: string;
  /** Running trip with GPS: minutes until the bus reaches the stop, and that clock time. */
  minutes?: number;
  at?: string;
  /** Running trip with GPS: kilometres the bus still has to drive to the stop. */
  km?: number;
  /** Running trip with GPS: minutes behind (+) or ahead (-) of the plan. */
  late?: number;
  passed: boolean;
};

/** When the trip's bus reaches a stop: planned always, live while the trip runs with GPS. */
export function stopEta(
  trip: Trip,
  route: Route | undefined,
  stopId: string,
  position?: Position,
  now = Date.now(),
): StopEta | null {
  if (!route) return null;
  const { stops, km } = geometry(route);
  const target = stops.findIndex((stop) => stop.id === stopId);
  if (target < 0) return null;
  const values = stopMinutes(route);
  const planned = addClock(trip.departure_time, values[target]);
  const passed = stopPassed(trip, stopId, route);
  if (trip.status !== 'running' || passed || !position) return { planned, passed };
  const next = stops.findIndex((stop) => stop.id === trip.next_stop_id);
  if (next < 0) return { planned, passed };

  let left: number;
  let minutes: number;
  if (next === 0) {
    // Still driving to the first stop: that distance plus the planned time from there.
    const toFirst = (metres(position, stops[0]) * roadFactor) / 1000;
    left = toFirst + km[target];
    minutes = (toFirst / averageSpeed(route)) * 60 + values[target];
  } else {
    // Kilometres left on each stretch, at that stretch's own average speed.
    const here = busKm(route, position, next);
    left = Math.max(0, km[target] - here);
    const stretch = km[next] - km[next - 1];
    const share = stretch > 0 ? (here - km[next - 1]) / stretch : 1;
    const nowAt = values[next - 1] + share * (values[next] - values[next - 1]);
    minutes = Math.max(0, values[target] - nowAt);
  }
  minutes = Math.round(minutes);
  const arrival = now + minutes * 60000;
  const departure = trip.departure_time.length === 5 ? `${trip.departure_time}:00` : trip.departure_time;
  const plannedAt = Date.parse(`${trip.service_date}T${departure}`) + values[target] * 60000;
  const late = Number.isFinite(plannedAt) ? Math.round((arrival - plannedAt) / 60000) : undefined;
  return { planned, minutes, at: clockOf(arrival), km: Math.round(left * 10) / 10, late, passed };
}

/** Short words for a delay: "on time", "4 min late", "2 min early". */
export function lateText(late?: number) {
  if (late == null) return '';
  if (Math.abs(late) <= 2) return 'on time';
  return late > 0 ? `${late} min late` : `${-late} min early`;
}

/** "14.2 km · 35 min · avg 24 km/h", marked estimated when no journey time was entered. */
export function journeyText(route: RouteInput) {
  if (route.stops.length < 2) return '';
  const length = routeKm(route);
  const values = stopMinutes(route);
  const minutes = Math.round(values[values.length - 1]);
  const speed = Math.round(averageSpeed(route));
  return route.journey_minutes
    ? `${length.toFixed(1)} km · ${minutes} min · avg ${speed} km/h`
    : `${length.toFixed(1)} km · about ${minutes} min at ${speed} km/h (estimated)`;
}
