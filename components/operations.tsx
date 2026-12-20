'use client';

import { useEffect, useRef, useState } from 'react';
import {
  BusFront,
  CalendarClock,
  CalendarOff,
  ChevronDown,
  GraduationCap,
  Mail,
  MapPin,
  Plus,
  Radio,
  Route as RouteIcon,
  Upload,
  UsersRound,
  X,
} from 'lucide-react';
import {
  dateInput,
  initials,
  roleLabel,
  timeLabel,
  weekdayLabels,
  type Person,
  type Role,
  type Snapshot,
  type StaffInvitation,
  type Vehicle,
  type View,
} from '../lib/model';
import { supabase } from '../lib/supabase';
import { Status, TripTable } from './trips';
import StaffDialog, { type StaffSelection } from './staff-dialog';
import RosterUpload from './roster-upload';
import StopPicker from './stop-picker';

export type EditKind =
  | 'vehicle'
  | 'route'
  | 'stop'
  | 'trip'
  | 'class'
  | 'student'
  | 'rider'
  | 'staff'
  | 'substitute'
  | 'schedule'
  | 'schedule_rider'
  | 'closure';
type Values = Record<string, string>;
type Option = [string, string];
const labels: Record<EditKind, string> = {
  vehicle: 'Add vehicle',
  route: 'Add route',
  stop: 'Add stop',
  trip: 'New trip',
  class: 'Add class',
  student: 'Add student',
  rider: 'Assign student to trip',
  staff: 'Invite staff',
  substitute: 'Replace a vehicle',
  schedule: 'Weekly schedule',
  schedule_rider: 'Add student to schedule',
  closure: 'School closure',
};

function failureText(failure: unknown, fallback = 'Could not save.') {
  return typeof failure === 'object' && failure && 'message' in failure
    ? String(failure.message)
    : fallback;
}

async function authorizedPost(path: string, body: unknown) {
  if (!supabase) throw new Error('Supabase is unavailable.');
  const { data: session } = await supabase.auth.getSession();
  const response = await fetch(path, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${session.session?.access_token}`,
    },
    body: JSON.stringify(body),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error ?? 'The request failed.');
  return result;
}

export default function Operations({
  view,
  data,
  profile,
  edit,
  setEdit,
  openTrip,
  onSaved,
}: {
  view: View;
  data: Snapshot;
  profile: Person;
  edit: EditKind | null;
  setEdit: (kind: EditKind | null) => void;
  openTrip: (id: string) => void;
  onSaved: (next?: Snapshot, message?: string) => Promise<void>;
}) {
  const manager = profile.role === 'management';
  const [staffSelection, setStaffSelection] = useState<StaffSelection | null>(null);
  const [trackerVehicle, setTrackerVehicle] = useState<Vehicle | null>(null);
  const [rosterClass, setRosterClass] = useState<string | null>(null);
  const [resending, setResending] = useState('');
  const [cancelling, setCancelling] = useState('');
  const invitations = data.staff_invitations ?? [];
  const invitedProfiles = new Set(invitations.map((item) => item.profile_id).filter(Boolean));
  const inviteState = (item: StaffInvitation) =>
    item.status === 'pending'
      ? 'Waiting to send'
      : item.status === 'processing'
        ? 'Sending now'
        : item.status === 'sent'
          ? `Email sent ${new Date(item.updated_at).toLocaleString([], { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}`
          : 'Not sent, needs review';
  async function resend(item: StaffInvitation) {
    setResending(item.id);
    try {
      await authorizedPost('/api/invitations/staff', { name: item.name, email: item.email, role: item.role });
      await onSaved(undefined, `Invitation for ${item.name} queued again.`);
    } catch (failure) {
      await onSaved(undefined, failure instanceof Error ? failure.message : 'The invitation could not be queued.');
    } finally {
      setResending('');
    }
  }
  async function cancelInvite(item: StaffInvitation) {
    if (cancelling !== item.id) {
      setCancelling(item.id);
      return;
    }
    setResending(item.id);
    try {
      if (!supabase) throw new Error('Supabase is unavailable.');
      const { data: session } = await supabase.auth.getSession();
      const response = await fetch('/api/invitations/staff', {
        method: 'DELETE',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.session?.access_token}`,
        },
        body: JSON.stringify({ id: item.id }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error ?? 'The invitation could not be cancelled.');
      await onSaved(undefined, `Invitation to ${item.email} cancelled. Its code no longer works.`);
    } catch (failure) {
      await onSaved(undefined, failure instanceof Error ? failure.message : 'The invitation could not be cancelled.');
    } finally {
      setResending('');
      setCancelling('');
    }
  }
  const uploadClasses = manager ? data.classes : data.classes.filter((item) => item.teacher_id === profile.id);
  const parentLabel = (studentId: string) => {
    const states = data.parent_status.filter((item) => item.student_id === studentId).map((item) => item.state);
    if (!states.length) return 'No parent linked';
    if (states.includes('active')) return 'Parent active';
    if (states.includes('needs_review')) return 'Parent invite needs review';
    if (states.some((state) => state === 'sent' || state === 'invited')) return 'Parent invited';
    return 'Parent invite queued';
  };
  // Students grouped by class, in roll-number order (then name), classes in name order.
  const byRoll = (a: (typeof data.students)[number], b: (typeof data.students)[number]) =>
    (Number.parseInt(a.roll_number ?? '', 10) || Infinity) - (Number.parseInt(b.roll_number ?? '', 10) || Infinity) ||
    a.name.localeCompare(b.name);
  const studentGroups = [
    ...data.classes.map((item) => ({
      id: item.id,
      name: item.name,
      teacher: data.people.find((person) => person.id === item.teacher_id)?.name ?? '',
      students: data.students.filter((student) => student.class_id === item.id).sort(byRoll),
    })),
    {
      id: 'other',
      name: 'Other students',
      teacher: '',
      students: data.students
        .filter((student) => !data.classes.some((item) => item.id === student.class_id))
        .sort(byRoll),
    },
  ].filter((group) => group.students.length);
  const [actionError, setActionError] = useState('');
  const [working, setWorking] = useState('');
  async function act(key: string, task: () => Promise<string | undefined>) {
    if (working) return;
    setWorking(key);
    setActionError('');
    try {
      const message = await task();
      await onSaved(undefined, message);
    } catch (failure) {
      setActionError(failureText(failure, 'The update failed.'));
    } finally {
      setWorking('');
    }
  }
  async function generateTrips() {
    if (!supabase) throw new Error('Supabase is unavailable.');
    const result = await supabase.rpc('generate_my_trips', { horizon_days: 14 });
    if (result.error) throw result.error;
    const { trips, riders, skipped } = result.data as { trips: number; riders: number; skipped: number };
    return `Created ${trips} trips and ${riders} roster entries${skipped ? ` (${skipped} skipped — check vehicle and crew availability)` : ''}.`;
  }
  const openTrips = data.trips.filter(
    (trip) => trip.status === 'scheduled' || trip.status === 'running',
  );
  return (
    <>
      {view === 'routes' && (
        <div className="stack">
          {manager && (
            <div className="toolbar">
              {(['route', 'stop', 'schedule', 'schedule_rider', 'rider', 'substitute', 'closure'] as const).map((kind) => (
                <button key={kind} className="secondary-button" onClick={() => setEdit(kind)}>
                  <Plus size={16} />
                  {labels[kind]}
                </button>
              ))}
            </div>
          )}
          <div className="route-cards">
            {data.routes.map((route) => (
              <article className="panel route-card" key={route.id}>
                <div className="panel-heading">
                  <span className="square-icon blue" style={{ color: route.color }}>
                    <RouteIcon size={20} />
                  </span>
                  <div>
                    <h2>{route.name}</h2>
                    <p>
                      {route.stops.length} stops ·{' '}
                      {route.path?.length ? 'Follows roads' : 'Straight-line preview'}
                    </p>
                  </div>
                </div>
                {manager && route.stops.length >= 2 && (
                  <button
                    className="secondary-button"
                    disabled={!!working}
                    onClick={() =>
                      void act('path' + route.id, async () => {
                        await authorizedPost('/api/routes/path', { routeId: route.id });
                        return `${route.name} now follows the road network.`;
                      })
                    }
                  >
                    <RouteIcon size={15} />
                    {working === 'path' + route.id
                      ? 'Building…'
                      : route.path?.length
                        ? 'Rebuild road route'
                        : 'Follow roads'}
                  </button>
                )}
                <ol className="route-stops">
                  {route.stops.map((stop) => (
                    <li key={stop.id}>
                      <MapPin size={15} />
                      {stop.name}
                    </li>
                  ))}
                </ol>
              </article>
            ))}
          </div>
          {actionError && (
            <p className="form-error" role="alert">
              {actionError}
            </p>
          )}
          {manager && (
            <section className="panel">
              <div className="panel-heading">
                <div>
                  <h2>
                    <CalendarClock size={19} /> Weekly schedules
                  </h2>
                  <p>Recurring trips are created automatically for the next 14 days.</p>
                </div>
                <button
                  className="secondary-button"
                  disabled={!!working || !data.schedules.length}
                  onClick={() => void act('generate', generateTrips)}
                >
                  {working === 'generate' ? 'Creating…' : 'Create upcoming trips'}
                </button>
              </div>
              {data.schedules.map((schedule) => {
                const riders = data.schedule_riders.filter((item) => item.schedule_id === schedule.id);
                const route = data.routes.find((item) => item.id === schedule.route_id);
                return (
                  <div className="schedule-row" key={schedule.id}>
                    <div className="directory-row">
                      <span className="square-icon blue">
                        <CalendarClock size={18} />
                      </span>
                      <span>
                        <strong>{schedule.label}</strong>
                        <small>
                          {route?.name ?? 'Route'} ·{' '}
                          {data.vehicles.find((item) => item.id === schedule.vehicle_id)?.label ?? 'Vehicle'} ·{' '}
                          {schedule.departure_time.slice(0, 5)} ·{' '}
                          {schedule.weekdays.map((day) => weekdayLabels[day - 1]).join(', ')}
                          {schedule.ends_on ? ` · until ${schedule.ends_on}` : ''}
                        </small>
                      </span>
                      <small>{riders.length} students</small>
                      <button
                        className="secondary-button"
                        disabled={!!working}
                        onClick={() =>
                          void act('active' + schedule.id, async () => {
                            const result = await supabase!.rpc('set_schedule_active', {
                              target_schedule: schedule.id,
                              enable: !schedule.active,
                            });
                            if (result.error) throw result.error;
                            return schedule.active
                              ? 'Schedule paused. Trips already created are unchanged.'
                              : 'Schedule resumed.';
                          })
                        }
                      >
                        {schedule.active ? 'Pause' : 'Resume'}
                      </button>
                    </div>
                    {!!riders.length && (
                      <ul className="schedule-riders">
                        {riders.map((rider) => (
                          <li key={rider.student_id}>
                            <span>
                              {data.students.find((item) => item.id === rider.student_id)?.name ?? 'Student'}
                              <small>
                                {' '}
                                · {route?.stops.find((stop) => stop.id === rider.pickup_stop_id)?.name} →{' '}
                                {route?.stops.find((stop) => stop.id === rider.dropoff_stop_id)?.name}
                              </small>
                            </span>
                            <button
                              className="plain-button"
                              disabled={!!working}
                              onClick={() =>
                                void act('rider' + rider.student_id, async () => {
                                  const result = await supabase!
                                    .from('schedule_riders')
                                    .delete()
                                    .eq('schedule_id', rider.schedule_id)
                                    .eq('student_id', rider.student_id);
                                  if (result.error) throw result.error;
                                  return 'Removed from future generated trips. Existing trips keep their roster.';
                                })
                              }
                            >
                              Remove
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                );
              })}
              {!data.schedules.length && (
                <p className="empty-note">
                  No weekly schedules yet. Add one to stop creating each day’s trips by hand.
                </p>
              )}
              {!!data.closures.length && (
                <>
                  <h3 className="subheading">
                    <CalendarOff size={16} /> School closures
                  </h3>
                  {data.closures.map((closure) => (
                    <div className="directory-row" key={closure.closed_on}>
                      <span>
                        <strong>{closure.closed_on}</strong>
                        <small>{closure.reason}</small>
                      </span>
                      <button
                        className="plain-button"
                        disabled={!!working}
                        onClick={() =>
                          void act('closure' + closure.closed_on, async () => {
                            const result = await supabase!
                              .from('school_closures')
                              .delete()
                              .eq('closed_on', closure.closed_on);
                            if (result.error) throw result.error;
                            return 'Closure removed. Use Create upcoming trips to restore scheduled trips.';
                          })
                        }
                      >
                        Remove
                      </button>
                    </div>
                  ))}
                </>
              )}
            </section>
          )}
          <section className="panel">
            <div className="panel-heading">
              <h2>Trip schedule</h2>
            </div>
            <TripTable data={data} onSelect={openTrip} />
            {manager &&
              openTrips.map((trip) => (
                <div className="directory-row" key={trip.id}>
                  <span>
                    <strong>{trip.label}</strong>
                    <small>
                      {trip.service_date} · {trip.departure_time.slice(0, 5)}
                    </small>
                  </span>
                  <button
                    className="secondary-button"
                    onClick={() => setStaffSelection({ kind: 'crew', id: trip.id })}
                  >
                    Assign crew
                  </button>
                </div>
              ))}
          </section>
        </div>
      )}
      {view === 'people' && (
        <div className="stack">
          <div className="toolbar">
            {(manager
              ? (['vehicle', 'staff', 'class', 'student'] as const)
              : profile.role === 'teacher'
                ? (['student'] as const)
                : []
            ).map((kind) => (
              <button key={kind} className="secondary-button" onClick={() => setEdit(kind)}>
                <Plus size={16} />
                {labels[kind]}
              </button>
            ))}
            {!!uploadClasses.length && (
              <button className="secondary-button" onClick={() => setRosterClass('')}>
                <Upload size={16} />
                Upload parents
              </button>
            )}
          </div>
          <div className="directory-grid">
            {manager && (
              <section className="panel">
                <div className="panel-heading">
                  <h2>
                    <BusFront size={19} /> Vehicles
                  </h2>
                </div>
                {data.vehicles.map((vehicle) => (
                  <div className="directory-row" key={vehicle.id}>
                    <span className="square-icon blue">
                      <BusFront size={18} />
                    </span>
                    <span>
                      <strong>{vehicle.label}</strong>
                      <small>
                        {vehicle.plate} · {vehicle.seats} seats
                      </small>
                    </span>
                    <Status status={vehicle.available ? 'available' : 'unavailable'} />
                    <button
                      className="secondary-button"
                      aria-label={`Set up background tracker for ${vehicle.label}`}
                      onClick={() => setTrackerVehicle(vehicle)}
                    >
                      <Radio size={15} />
                      {data.trackers.some((item) => item.vehicle_id === vehicle.id) ? 'Tracker' : 'Add tracker'}
                    </button>
                  </div>
                ))}
                {!data.vehicles.length && <p className="empty-note">No vehicles registered.</p>}
              </section>
            )}
            <section className="panel">
              <div className="panel-heading">
                <h2>
                  <GraduationCap size={20} /> Classes
                </h2>
              </div>
              {data.classes.map((item) => (
                <div className="directory-row" key={item.id}>
                  <span className="square-icon green">
                    <GraduationCap size={18} />
                  </span>
                  <span>
                    <strong>{item.name}</strong>
                    <small>
                      {data.people.find((person) => person.id === item.teacher_id)?.name ??
                        'Teacher unassigned'}
                    </small>
                  </span>
                  <small>
                    {data.students.filter((student) => student.class_id === item.id).length} students
                  </small>
                  {uploadClasses.some((allowed) => allowed.id === item.id) && (
                    <button
                      className="secondary-button"
                      aria-label={`Upload parents for ${item.name}`}
                      onClick={() => setRosterClass(item.id)}
                    >
                      <Upload size={15} />
                    </button>
                  )}
                  {manager && (
                    <button
                      className="secondary-button"
                      aria-label={`Assign teacher for ${item.name}`}
                      onClick={() => setStaffSelection({ kind: 'class', id: item.id })}
                    >
                      Assign
                    </button>
                  )}
                </div>
              ))}
              {!data.classes.length && <p className="empty-note">No classes assigned.</p>}
            </section>
            {manager && (
              <section className="panel">
                <div className="panel-heading">
                  <h2>
                    <UsersRound size={18} /> Staff
                  </h2>
                </div>
                {data.people
                  .filter((person) => person.role !== 'parent' && !invitedProfiles.has(person.id))
                  .map((person) => (
                    <div className="directory-row" key={person.id}>
                      <span className="avatar">{initials(person.name)}</span>
                      <span>
                        <strong>{person.name}</strong>
                        <small>
                          {roleLabel[person.role]} ·{' '}
                          {person.disabled_at
                            ? 'Suspended'
                            : person.setup_complete
                              ? 'Active'
                              : 'Invited'}
                        </small>
                      </span>
                      {person.role !== 'management' && (
                        <button
                          className="secondary-button"
                          aria-label={`Manage ${person.name}`}
                          onClick={() => setStaffSelection({ kind: 'account', id: person.id })}
                        >
                          Manage
                        </button>
                      )}
                    </div>
                  ))}
                {!!invitations.length && (
                  <div className="invite-list">
                    <h3>
                      Invitations <span>{invitations.length}</span>
                    </h3>
                    {invitations.map((item) => (
                      <div className="directory-row" key={item.id}>
                        <span className="avatar">
                          <Mail size={15} />
                        </span>
                        <span>
                          <strong>{item.name}</strong>
                          <small>
                            {roleLabel[item.role]} · {item.email}
                          </small>
                          <small className={`invite-state ${item.status}`}>{inviteState(item)}</small>
                        </span>
                        {item.status !== 'processing' && (
                          <span className="invite-actions">
                            {cancelling !== item.id && (
                              <button
                                className="secondary-button"
                                disabled={resending === item.id}
                                aria-label={`Resend invitation to ${item.name}`}
                                onClick={() => void resend(item)}
                              >
                                {resending === item.id ? 'Working…' : 'Resend'}
                              </button>
                            )}
                            <button
                              className={`secondary-button ${cancelling === item.id ? 'danger-button' : ''}`}
                              disabled={resending === item.id}
                              aria-label={`Cancel invitation to ${item.email}`}
                              onClick={() => void cancelInvite(item)}
                              onBlur={() => setCancelling((current) => (current === item.id ? '' : current))}
                            >
                              {cancelling === item.id ? 'Tap again to cancel' : 'Cancel'}
                            </button>
                          </span>
                        )}
                      </div>
                    ))}
                    <p className="form-hint">
                      Invitations are emailed on the next Apps Script run (about every 5 minutes). Someone
                      moves to the staff list once they finish setting up their account. Resend sends a new
                      code if the old one expired. Wrong email? Cancel it (its code stops working) and
                      invite the correct address.
                    </p>
                  </div>
                )}
              </section>
            )}
            <section className="panel">
              <div className="panel-heading">
                <div>
                  <h2>Students</h2>
                  {!!data.students.length && (
                    <p>
                      {data.students.length} students in {studentGroups.length}{' '}
                      {studentGroups.length === 1 ? 'class' : 'classes'}
                    </p>
                  )}
                </div>
              </div>
              {studentGroups.map((group) => (
                <details className="class-group" key={group.id} open={studentGroups.length === 1}>
                  <summary>
                    <span className="square-icon green">
                      <UsersRound size={16} />
                    </span>
                    <span className="class-group-name">
                      <strong>{group.name}</strong>
                      <small>
                        {group.students.length} {group.students.length === 1 ? 'student' : 'students'}
                        {group.teacher ? ` · ${group.teacher}` : ''}
                      </small>
                    </span>
                    <ChevronDown size={17} className="class-group-arrow" aria-hidden="true" />
                  </summary>
                  {group.students.map((student) => (
                    <div className="directory-row" key={student.id}>
                      <span className="avatar">{initials(student.name)}</span>
                      <span>
                        <strong>{student.name}</strong>
                        <small>
                          {student.roll_number ? `Roll ${student.roll_number} · ` : ''}
                          {parentLabel(student.id)}
                        </small>
                      </span>
                    </div>
                  ))}
                </details>
              ))}
              {!data.students.length && <p className="empty-note">No students on your rosters.</p>}
            </section>
          </div>
        </div>
      )}
      {manager && staffSelection && (
        <StaffDialog
          key={staffSelection.id}
          selection={staffSelection}
          data={data}
          onClose={() => setStaffSelection(null)}
          onSaved={onSaved}
        />
      )}
      {rosterClass !== null && (
        <RosterUpload
          classes={uploadClasses}
          initialClass={rosterClass || undefined}
          data={data}
          onClose={() => setRosterClass(null)}
          onSaved={onSaved}
        />
      )}
      {manager && trackerVehicle && (
        <TrackerDialog
          key={trackerVehicle.id}
          vehicle={trackerVehicle}
          tracker={data.trackers.find((item) => item.vehicle_id === trackerVehicle.id)}
          onClose={() => setTrackerVehicle(null)}
          onSaved={onSaved}
        />
      )}
      {edit && (
        <EditDialog
          key={edit}
          kind={edit}
          data={data}
          profile={profile}
          onClose={() => setEdit(null)}
          onSaved={onSaved}
        />
      )}
    </>
  );
}

function EditDialog({
  kind,
  data,
  profile,
  onClose,
  onSaved,
}: {
  kind: EditKind;
  data: Snapshot;
  profile: Person;
  onClose: () => void;
  onSaved: (next?: Snapshot, message?: string) => Promise<void>;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [tripId, setTripId] = useState('');
  const [routeId, setRouteId] = useState('');
  const route = data.routes.find(
    (item) =>
      item.id ===
      (kind === 'rider'
        ? data.trips.find((trip) => trip.id === tripId)?.route_id
        : kind === 'schedule_rider'
          ? data.schedules.find((schedule) => schedule.id === tripId)?.route_id
          : routeId),
  );
  const options = (values: { id: string; name?: string; label?: string }[]): Option[] =>
    values.map((item) => [item.id, item.name ?? item.label ?? item.id]);
  const select = (
    name: string,
    label: string,
    choices: Option[],
    required = true,
    changed?: (value: string) => void,
  ) => (
    <label>
      {label}
      <select
        name={name}
        defaultValue=""
        required={required}
        onChange={(event) => changed?.(event.target.value)}
      >
        <option value="">{required ? 'Select…' : 'Unassigned'}</option>
        {choices.map(([value, caption]) => (
          <option key={value} value={value}>
            {caption}
          </option>
        ))}
      </select>
    </label>
  );
  const field = (
    name: string,
    label: string,
    type = 'text',
    defaultValue?: string,
    extra?: React.InputHTMLAttributes<HTMLInputElement>,
  ) => (
    <label>
      {label}
      <input
        type={type}
        name={name}
        required
        defaultValue={defaultValue}
        maxLength={type === 'text' ? 100 : undefined}
        {...extra}
      />
    </label>
  );
  const staff = (role: Role) =>
    options(data.people.filter((person) => person.role === role && !person.disabled_at));

  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError('');
    const form = new FormData(event.currentTarget);
    const values = Object.fromEntries(
      [...form].map(([key, value]) => [key, String(value).trim()]),
    );
    try {
      const payload = buildPayload(kind, values, route?.stops[0]?.id ?? null);
      if (!supabase) throw new Error('Supabase is unavailable.');
      let message: string | undefined;
      if (kind === 'schedule' || kind === 'schedule_rider') {
        const weekdays = form.getAll('weekdays').map(Number);
        if (kind === 'schedule' && !weekdays.length) throw new Error('Choose at least one weekday.');
        const record =
          kind === 'schedule' ? { ...payload, weekdays, ends_on: values.ends_on || null } : payload;
        const saved = await supabase
          .from(kind === 'schedule' ? 'trip_schedules' : 'schedule_riders')
          .insert({ ...record, school_id: profile.school_id });
        if (saved.error) throw saved.error;
        const generated = await supabase.rpc('generate_my_trips', { horizon_days: 14 });
        if (generated.error) throw generated.error;
        message = `Saved. ${generated.data.trips} new trips and ${generated.data.riders} roster entries created for the next 14 days.`;
      } else if (kind === 'closure') {
        const result = await supabase.rpc('add_school_closure', {
          closure_date: values.closed_on,
          closure_reason: values.reason,
        });
        if (result.error) throw result.error;
        message = result.data
          ? `Closure saved. ${result.data} scheduled trips were cancelled and families notified.`
          : 'Closure saved.';
      } else if (kind === 'staff') {
        const { data: session } = await supabase.auth.getSession();
        const response = await fetch('/api/invitations/staff', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${session.session?.access_token}`,
          },
          body: JSON.stringify(payload),
        });
        if (!response.ok)
          throw new Error((await response.json()).error ?? 'The invitation could not be sent.');
      } else if (kind === 'substitute') {
        const result = await supabase.rpc('replace_vehicle', payload);
        if (result.error) throw result.error;
      } else {
        const tables = {
          vehicle: 'vehicles',
          route: 'routes',
          stop: 'route_stops',
          trip: 'trips',
          class: 'classes',
          student: 'students',
          rider: 'riders',
        };
        const result = await supabase
          .from(tables[kind])
          .insert({ ...payload, school_id: profile.school_id });
        if (result.error) throw result.error;
      }
      await onSaved(undefined, kind === 'staff' ? 'Invitation queued for email delivery.' : message);
      onClose();
    } catch (failure) {
      setError(failureText(failure));
    } finally {
      setBusy(false);
    }
  }

  return (
    <dialog
      ref={dialog}
      className="edit-dialog"
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onClose();
      }}
      aria-labelledby="edit-title"
    >
      <div className="dialog-heading">
        <h2 id="edit-title">{labels[kind]}</h2>
        <button className="icon-button" disabled={busy} aria-label="Close form" onClick={onClose}>
          <X size={21} />
        </button>
      </div>
      <form className="form-stack" onSubmit={submit}>
        {kind === 'vehicle' && (
          <>
            {field('label', 'Vehicle label')}
            {field('plate', 'Registration number')}
            {field('seats', 'Student seats', 'number', '24', { min: 1, max: 100 })}
          </>
        )}
        {kind === 'route' && (
          <>
            {field('name', 'Route name')}
            {select('color', 'Route color', [
              ['#335cde', 'Blue'],
              ['#138b77', 'Green'],
              ['#a65d15', 'Amber'],
              ['#784ac8', 'Violet'],
            ])}
          </>
        )}
        {kind === 'stop' && (
          <>
            {select('route_id', 'Route', options(data.routes), true, setRouteId)}
            {field('name', 'Stop name')}
            {field('sequence', 'Stop order', 'number', undefined, { min: 1, max: 250 })}
            <StopPicker
              nearby={
                data.routes.find((item) => item.id === routeId)?.stops ??
                data.routes.flatMap((item) => item.stops)
              }
            />
          </>
        )}
        {kind === 'trip' && (
          <>
            {field('label', 'Trip name', 'text', 'Afternoon drop-off')}
            {select('route_id', 'Route', options(data.routes), true, setRouteId)}
            {select(
              'vehicle_id',
              'Vehicle',
              options(data.vehicles.filter((vehicle) => vehicle.available)),
            )}
            <div className="form-columns">
              {field('service_date', 'Service date', 'date', dateInput())}
              {field('departure_time', 'Departure time', 'time', '15:15')}
            </div>
            {select('driver_id', 'Driver', staff('driver'), false)}
            {select('attendant_id', 'Bus attendant', staff('attendant'), false)}
          </>
        )}
        {kind === 'schedule' && (
          <>
            {field('label', 'Schedule name', 'text', 'Afternoon drop-off')}
            {select('route_id', 'Route', options(data.routes), true, setRouteId)}
            {select('vehicle_id', 'Vehicle', options(data.vehicles.filter((vehicle) => vehicle.available)))}
            <fieldset className="weekday-picker">
              <legend>Runs on</legend>
              {weekdayLabels.map((day, index) => (
                <label key={day}>
                  <input type="checkbox" name="weekdays" value={index + 1} defaultChecked={index < 5} />
                  {day}
                </label>
              ))}
            </fieldset>
            <div className="form-columns">
              {field('departure_time', 'Departure time', 'time', '15:15')}
              {field('starts_on', 'Starts on', 'date', dateInput())}
            </div>
            <label>
              Ends on (optional)
              <input type="date" name="ends_on" />
            </label>
            {select('driver_id', 'Driver', staff('driver'), false)}
            {select('attendant_id', 'Bus attendant', staff('attendant'), false)}
          </>
        )}
        {kind === 'schedule_rider' && (
          <>
            {select(
              'schedule_id',
              'Weekly schedule',
              data.schedules
                .filter((schedule) => schedule.active)
                .map((schedule) => [
                  schedule.id,
                  `${schedule.label} · ${schedule.departure_time.slice(0, 5)} · ${schedule.weekdays
                    .map((day) => weekdayLabels[day - 1])
                    .join(', ')}`,
                ]),
              true,
              setTripId,
            )}
            {select('student_id', 'Student', options(data.students))}
            {select('pickup_stop_id', 'Pickup stop', options(route?.stops ?? []))}
            {select('dropoff_stop_id', 'Drop-off stop', options(route?.stops ?? []))}
          </>
        )}
        {kind === 'closure' && (
          <>
            {field('closed_on', 'Closed on', 'date', dateInput())}
            {field('reason', 'Reason', 'text', 'Public holiday')}
            <p className="form-hint">
              Scheduled trips generated for this date are cancelled and families are notified.
            </p>
          </>
        )}
        {kind === 'class' && (
          <>
            {field('name', 'Class name')}
            {select('teacher_id', 'Class teacher', staff('teacher'), false)}
          </>
        )}
        {kind === 'student' && (
          <>
            {field('name', 'Student name')}
            <label>
              Roll number (optional)
              <input type="text" name="roll_number" maxLength={20} />
            </label>
            {select(
              'class_id',
              'Class',
              options(
                profile.role === 'teacher'
                  ? data.classes.filter((item) => item.teacher_id === profile.id)
                  : data.classes,
              ),
            )}
          </>
        )}
        {kind === 'staff' && (
          <>
            {field('name', 'Staff name')}
            {field('email', 'Email address', 'email')}
            {select('role', 'Staff role', [
              ['teacher', 'Class teacher'],
              ['driver', 'Driver'],
              ['attendant', 'Bus attendant'],
            ])}
          </>
        )}
        {kind === 'rider' && (
          <>
            {select(
              'trip_id',
              'Trip',
              data.trips
                .filter((trip) => trip.status === 'scheduled')
                .map((trip) => [
                  trip.id,
                  `${trip.label} · ${trip.service_date} · ${trip.departure_time.slice(0, 5)}`,
                ]),
              true,
              setTripId,
            )}
            {select('student_id', 'Student', options(data.students))}
            {select('pickup_stop_id', 'Pickup stop', options(route?.stops ?? []))}
            {select('dropoff_stop_id', 'Drop-off stop', options(route?.stops ?? []))}
          </>
        )}
        {kind === 'substitute' && (
          <>
            {select(
              'target_trip',
              'Trip',
              data.trips
                .filter((trip) => ['running', 'scheduled'].includes(trip.status))
                .map((trip) => [
                  trip.id,
                  `${trip.label} · ${data.vehicles.find((vehicle) => vehicle.id === trip.vehicle_id)?.label ?? 'Vehicle'}`,
                ]),
            )}
            {select(
              'replacement_vehicle',
              'Replacement vehicle',
              options(data.vehicles.filter((vehicle) => vehicle.available)),
            )}
          </>
        )}
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <div className="dialog-actions">
          <button className="secondary-button" type="button" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button className="primary-button" disabled={busy}>
            {busy ? 'Saving…' : kind === 'staff' ? 'Invite staff' : 'Save'}
          </button>
        </div>
      </form>
    </dialog>
  );
}

function buildPayload(
  kind: EditKind,
  values: Values,
  firstStop: string | null,
): Record<string, string | number | null> {
  switch (kind) {
    case 'vehicle':
      return { label: values.label, plate: values.plate, seats: Number(values.seats) };
    case 'stop':
      return {
        ...values,
        lat: Number(values.lat),
        lng: Number(values.lng),
        sequence: Number(values.sequence),
      };
    case 'trip':
      return {
        ...values,
        driver_id: values.driver_id || null,
        attendant_id: values.attendant_id || null,
        next_stop_id: firstStop,
      };
    case 'class':
      return { ...values, teacher_id: values.teacher_id || null };
    case 'student':
      return { name: values.name, class_id: values.class_id, roll_number: values.roll_number || null };
    case 'schedule':
      return {
        label: values.label,
        route_id: values.route_id,
        vehicle_id: values.vehicle_id,
        departure_time: values.departure_time,
        starts_on: values.starts_on,
        driver_id: values.driver_id || null,
        attendant_id: values.attendant_id || null,
      };
    default:
      return values;
  }
}

function TrackerDialog({
  vehicle,
  tracker,
  onClose,
  onSaved,
}: {
  vehicle: Vehicle;
  tracker?: Snapshot['trackers'][number];
  onClose: () => void;
  onSaved: (next?: Snapshot, message?: string) => Promise<void>;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [issued, setIssued] = useState<{ deviceId: string; serverUrl: string } | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  async function run(action: 'issue' | 'remove') {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const result = await authorizedPost('/api/trackers', { vehicleId: vehicle.id, action });
      if (action === 'issue') {
        setIssued(result);
        await onSaved(undefined, 'Tracker device ID created. Enter it in the tracking app now.');
      } else {
        await onSaved(undefined, 'Tracker removed.');
        onClose();
      }
    } catch (failure) {
      setError(failureText(failure));
    } finally {
      setBusy(false);
    }
  }

  return (
    <dialog
      ref={dialog}
      className="edit-dialog"
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onClose();
      }}
      aria-labelledby="tracker-title"
    >
      <div className="dialog-heading">
        <h2 id="tracker-title">Background tracker · {vehicle.label}</h2>
        <button className="icon-button" disabled={busy} aria-label="Close" onClick={onClose}>
          <X size={21} />
        </button>
      </div>
      <div className="form-stack">
        <p className="form-hint">
          Install the free <strong>Traccar Client</strong> app on a phone that stays on this bus. It keeps
          reporting with the screen locked. Positions are used only while this vehicle has a running trip.
        </p>
        {tracker && !issued && (
          <p className="form-hint">
            Configured {timeLabel(tracker.created_at)} {new Date(tracker.created_at).toLocaleDateString()} ·{' '}
            {tracker.last_seen_at
              ? `last report ${new Date(tracker.last_seen_at).toLocaleString()}`
              : 'no reports received yet'}
            . Issuing a new device ID disconnects the phone that uses the current one.
          </p>
        )}
        {issued && (
          <>
            <label>
              Server URL
              <input readOnly value={issued.serverUrl} onFocus={(event) => event.currentTarget.select()} />
            </label>
            <label>
              Device identifier
              <input readOnly value={issued.deviceId} onFocus={(event) => event.currentTarget.select()} />
            </label>
            <ol className="tracker-steps">
              <li>In Traccar Client, set Server URL and Device identifier to the values above.</li>
              <li>Set location accuracy to High and the reporting interval to 10–15 seconds.</li>
              <li>Allow location access “All the time” and turn off battery optimisation for the app.</li>
              <li>Switch Service status on. Keep this identifier private; it is shown only once.</li>
            </ol>
          </>
        )}
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <div className="dialog-actions">
          {tracker && (
            <button className="secondary-button" disabled={busy} onClick={() => void run('remove')}>
              Remove tracker
            </button>
          )}
          <button className="primary-button" disabled={busy} onClick={() => void run('issue')}>
            {busy ? 'Saving…' : tracker || issued ? 'Issue new device ID' : 'Create device ID'}
          </button>
        </div>
      </div>
    </dialog>
  );
}
