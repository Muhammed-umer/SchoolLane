'use client';

import { useEffect, useRef, useState } from 'react';
import { BusFront, GraduationCap, MapPin, Plus, Route as RouteIcon, UsersRound, X } from 'lucide-react';
import {
  dateInput,
  initials,
  roleLabel,
  type Person,
  type Role,
  type Snapshot,
  type View,
} from '../lib/model';
import { supabase } from '../lib/supabase';
import { Status, TripTable } from './trips';
import StaffDialog, { type StaffSelection } from './staff-dialog';

export type EditKind =
  'vehicle' | 'route' | 'stop' | 'trip' | 'class' | 'student' | 'rider' | 'staff' | 'substitute';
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
};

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
  const openTrips = data.trips.filter(
    (trip) => trip.status === 'scheduled' || trip.status === 'running',
  );
  return (
    <>
      {view === 'routes' && (
        <div className="stack">
          {manager && (
            <div className="toolbar">
              {(['route', 'stop', 'rider', 'substitute'] as const).map((kind) => (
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
                    <p>{route.stops.length} stops</p>
                  </div>
                </div>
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
              : (['student'] as const)
            ).map((kind) => (
              <button key={kind} className="secondary-button" onClick={() => setEdit(kind)}>
                <Plus size={16} />
                {labels[kind]}
              </button>
            ))}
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
                  .filter((person) => person.role !== 'parent')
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
              </section>
            )}
            <section className="panel">
              <div className="panel-heading">
                <h2>Students</h2>
              </div>
              {data.students.map((student) => (
                <div className="directory-row" key={student.id}>
                  <span className="avatar">{initials(student.name)}</span>
                  <span>
                    <strong>{student.name}</strong>
                    <small>
                      {data.classes.find((item) => item.id === student.class_id)?.name ?? 'Class roster'}
                    </small>
                  </span>
                </div>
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
      item.id === (kind === 'rider' ? data.trips.find((trip) => trip.id === tripId)?.route_id : routeId),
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
    const values = Object.fromEntries(
      [...new FormData(event.currentTarget)].map(([key, value]) => [key, String(value).trim()]),
    );
    try {
      const payload = buildPayload(kind, values, route?.stops[0]?.id ?? null);
      if (!supabase) throw new Error('Supabase is unavailable.');
      if (kind === 'staff') {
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
      await onSaved(undefined, kind === 'staff' ? 'Invitation queued for email delivery.' : undefined);
      onClose();
    } catch (failure) {
      setError(
        typeof failure === 'object' && failure && 'message' in failure
          ? String(failure.message)
          : 'Could not save.',
      );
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
            <div className="form-columns">
              {field('lat', 'Latitude', 'number', undefined, { min: -85, max: 85, step: 'any' })}
              {field('lng', 'Longitude', 'number', undefined, { min: -180, max: 180, step: 'any' })}
            </div>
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
        {kind === 'class' && (
          <>
            {field('name', 'Class name')}
            {select('teacher_id', 'Class teacher', staff('teacher'), false)}
          </>
        )}
        {kind === 'student' && (
          <>
            {field('name', 'Student name')}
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
    default:
      return values;
  }
}
