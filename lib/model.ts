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
export type Route = { id: string; name: string; color: string; stops: Stop[] };
export type Stop = Point & { id: string; route_id: string; name: string; sequence: number };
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
};
export type Position = Point & { trip_id: string; recorded_at: string };
export type Student = { id: string; name: string; class_id: string };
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
};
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
};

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
