export type Role = 'management' | 'teacher' | 'attendant' | 'driver' | 'parent';
export type View = 'overview' | 'fleet' | 'routes' | 'people' | 'messages' | 'notifications';
export type Point = { lat: number; lng: number };
export type Person = {
  id: string;
  school_id: string;
  name: string;
  role: Role;
  setup_complete: boolean;
  disabled_at?: string | null;
};
export type Vehicle = { id: string; label: string; plate: string; seats: number; available: boolean };
export type Route = {
  id: string;
  name: string;
  color: string;
  stops: Stop[];
  path?: [number, number][] | null;
  // Set when a route with trip history was deleted: kept for past trips, hidden everywhere else.
  archived_at?: string | null;
  // The bus that normally drives this route; new schedules on it use this bus.
  vehicle_id?: string | null;
  // Usual minutes from the first stop to the last; stop times are spread over it by distance.
  journey_minutes?: number | null;
};
export type Stop = Point & {
  id: string;
  route_id: string;
  name: string;
  sequence: number;
  // Optional: minutes after departure that the bus reaches this stop.
  planned_minutes?: number | null;
};
export type Trip = {
  id: string;
  route_id: string;
  vehicle_id: string;
  driver_id: string | null;
  attendant_id: string | null;
  label: string;
  service_date: string;
  departure_time: string;
  status: 'scheduled' | 'running' | 'completed' | 'cancelled';
  next_stop_id: string | null;
  eta_minutes: number | null;
  eta_updated_at?: string | null;
  schedule_id?: string | null;
};
export type Schedule = {
  id: string;
  route_id: string;
  vehicle_id: string;
  driver_id: string | null;
  attendant_id: string | null;
  label: string;
  departure_time: string;
  weekdays: number[];
  starts_on: string;
  ends_on: string | null;
  active: boolean;
};
export type ScheduleRider = {
  schedule_id: string;
  student_id: string;
  pickup_stop_id: string;
  dropoff_stop_id: string;
};
export type Closure = { closed_on: string; reason: string };
export type Tracker = { vehicle_id: string; created_at: string; last_seen_at: string | null };
export type Position = Point & { trip_id: string; recorded_at: string };
export type Student = { id: string; name: string; class_id: string; roll_number?: string | null };
export type ParentStatus = {
  student_id: string;
  email: string;
  state: 'active' | 'invited' | 'pending' | 'processing' | 'sent' | 'needs_review';
};
export type SchoolClass = { id: string; name: string; teacher_id: string | null };
export type Rider = {
  id: string;
  trip_id: string;
  student_id: string;
  pickup_stop_id: string;
  dropoff_stop_id: string;
  status: 'expected' | 'boarded' | 'dropped_off' | 'absent';
  updated_at: string;
  home_confirmed_at?: string | null;
  absence_reported_by?: string | null;
  absence_reported_at?: string | null;
};

// Mirrors public.stop_passed: true once the bus has gone past the stop or the trip is over.
export function stopPassed(trip: Trip, stopId: string, route?: Route) {
  if (trip.status === 'completed' || trip.status === 'cancelled') return true;
  if (trip.status !== 'running') return false;
  const stops = route?.stops ?? [];
  const next = stops.find((stop) => stop.id === trip.next_stop_id);
  const target = stops.find((stop) => stop.id === stopId);
  if (!next) return true;
  return !!target && next.sequence > target.sequence;
}
export type Room = {
  id: string;
  kind: 'class' | 'vehicle';
  name: string;
  class_id: string | null;
  vehicle_id: string | null;
};
export type Message = {
  id: string;
  room_id: string;
  author_id: string;
  author_name: string;
  body: string;
  created_at: string;
};
export type Notice = {
  id: string;
  title: string;
  body: string;
  kind: string;
  created_at: string;
  read_at: string | null;
};

export type Snapshot = {
  vehicles: Vehicle[];
  routes: Route[];
  trips: Trip[];
  positions: Position[];
  students: Student[];
  classes: SchoolClass[];
  riders: Rider[];
  people: Person[];
  rooms: Room[];
  notices: Notice[];
  schedules: Schedule[];
  schedule_riders: ScheduleRider[];
  closures: Closure[];
  trackers: Tracker[];
  parent_status: ParentStatus[];
  staff_invitations: StaffInvitation[];
};

export type StaffInvitation = {
  id: string;
  name: string;
  email: string;
  role: 'teacher' | 'driver' | 'attendant';
  status: 'pending' | 'processing' | 'sent' | 'needs_review';
  updated_at: string;
  profile_id: string | null;
};

export const emptySnapshot: Snapshot = {
  vehicles: [],
  routes: [],
  trips: [],
  positions: [],
  students: [],
  classes: [],
  riders: [],
  people: [],
  rooms: [],
  notices: [],
  schedules: [],
  schedule_riders: [],
  closures: [],
  trackers: [],
  parent_status: [],
  staff_invitations: [],
};

export const weekdayLabels = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export const roleLabel: Record<Role, string> = {
  management: 'Management',
  teacher: 'Class teacher',
  attendant: 'Bus attendant',
  driver: 'Driver',
  parent: 'Parent',
};

export const initials = (name: string) =>
  name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0])
    .join('')
    .toUpperCase();
export const timeLabel = (timestamp: string) =>
  new Date(timestamp).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
export const dateInput = () => {
  const now = new Date();
  return new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
};

export function trackingText(position: Position | undefined, now = Date.now()) {
  if (!position) return 'Awaiting GPS';
  const seconds = Math.max(0, Math.round((now - Date.parse(position.recorded_at)) / 1000));
  if (seconds > 45) return 'Tracking delayed';
  return `Updated ${seconds}s ago`;
}
