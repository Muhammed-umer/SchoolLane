import { stopPassed, type Point, type Position, type Route, type Trip } from './model';

// Arrival times for stops.
//
// Planned time: minutes after departure for each stop. A stop's own planned_minutes wins; the
// first stop is 0 and the last is the route's journey_minutes. Stops in between are spread over
// the gap by distance along the route. With no journey time, a city bus average is assumed
// (road distance about 1.4x straight-line, 20 km/h).
//
// Live time (trip running): minutes to the next stop from GPS (trip.eta_minutes, kept fresh by
// the server, counted down since it was last updated), plus the planned gap from that stop to
// the stop asked about. Delay = live arrival minus planned arrival.

const roadFactor = 1.4;
const metresPerMinute = (20 * 1000) / 60;

function metres(a: Point, b: Point) {
  const radians = (value: number) => (value * Math.PI) / 180;
  const h =
    Math.sin(radians(b.lat - a.lat) / 2) ** 2 +
    Math.cos(radians(a.lat)) * Math.cos(radians(b.lat)) * Math.sin(radians(b.lng - a.lng) / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.sqrt(h));
}

export const driveMinutes = (from: Point, to: Point) => (metres(from, to) * roadFactor) / metresPerMinute;

/** Minutes after departure for every stop on the route, by stop id. */
export function plannedMinutes(route: Pick<Route, 'stops' | 'journey_minutes'>): Map<string, number> {
  const stops = [...route.stops].sort((a, b) => a.sequence - b.sequence);
  const result = new Map<string, number>();
  if (!stops.length) return result;
  // Distance along the route to each stop.
  const along = [0];
  for (let index = 1; index < stops.length; index++)
    along.push(along[index - 1] + metres(stops[index - 1], stops[index]) * roadFactor);
  // Known times: the first stop, any stop with its own minutes, the last stop's journey time.
  const known = stops.map((stop, index) =>
    stop.planned_minutes != null
      ? stop.planned_minutes
      : index === 0
        ? 0
        : index === stops.length - 1 && route.journey_minutes
          ? route.journey_minutes
          : null,
  );
  let previous = 0;
  for (let index = 0; index < stops.length; index++) {
    let value = known[index];
    if (value == null) {
      let before = index - 1;
      while (known[before] == null) before--;
      const after = known.findIndex((item, at) => at > index && item != null);
      const start = known[before]!;
      if (after < 0) value = start + (along[index] - along[before]) / metresPerMinute;
      else {
        const span = along[after] - along[before];
        const share = span > 0 ? (along[index] - along[before]) / span : (index - before) / (after - before);
        value = start + share * (known[after]! - start);
      }
    }
    // Never earlier than the stop before it.
    previous = Math.max(previous, value);
    result.set(stops[index].id, Math.round(previous));
  }
  return result;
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
  /** Running trip only: minutes until the bus reaches the stop, and that clock time. */
  minutes?: number;
  at?: string;
  /** Running trip only: minutes behind (+) or ahead (-) of the plan. */
  late?: number;
  passed: boolean;
};

/** When the trip's bus reaches a stop: planned always, live while the trip is running. */
export function stopEta(
  trip: Trip,
  route: Route | undefined,
  stopId: string,
  position?: Position,
  now = Date.now(),
): StopEta | null {
  if (!route) return null;
  const plan = plannedMinutes(route);
  const offset = plan.get(stopId);
  if (offset == null) return null;
  const planned = addClock(trip.departure_time, offset);
  const passed = stopPassed(trip, stopId, route);
  if (trip.status !== 'running' || passed) return { planned, passed };
  const next = route.stops.find((stop) => stop.id === trip.next_stop_id);
  if (!next) return { planned, passed };
  // Minutes to the next stop: the server's GPS ETA counted down, else straight from the position.
  let toNext: number | null = null;
  if (trip.eta_minutes != null) {
    const since = trip.eta_updated_at ? Math.max(0, (now - Date.parse(trip.eta_updated_at)) / 60000) : 0;
    toNext = Math.max(0, trip.eta_minutes - since);
  } else if (position) toNext = driveMinutes(position, next);
  if (toNext == null) return { planned, passed };
  const minutes = Math.max(0, Math.round(toNext + (offset - (plan.get(next.id) ?? 0))));
  const arrival = now + minutes * 60000;
  const plannedAt = Date.parse(`${trip.service_date}T${trip.departure_time.length === 5 ? trip.departure_time + ':00' : trip.departure_time}`) + offset * 60000;
  const late = Number.isFinite(plannedAt) ? Math.round((arrival - plannedAt) / 60000) : undefined;
  return { planned, minutes, at: clockOf(arrival), late, passed };
}

/** Short words for a delay: "on time", "4 min late", "2 min early". */
export function lateText(late?: number) {
  if (late == null) return '';
  if (Math.abs(late) <= 2) return 'on time';
  return late > 0 ? `${late} min late` : `${-late} min early`;
}

/** The route's usual journey time and whether it was set or estimated from distance. */
export function journeyText(route: Pick<Route, 'stops' | 'journey_minutes'>) {
  if (route.stops.length < 2) return '';
  const sorted = [...route.stops].sort((a, b) => a.sequence - b.sequence);
  const last = sorted[sorted.length - 1];
  const minutes = plannedMinutes(route).get(last.id) ?? 0;
  return route.journey_minutes || last.planned_minutes != null
    ? `Journey ${minutes} min`
    : `Journey about ${minutes} min (estimated)`;
}

