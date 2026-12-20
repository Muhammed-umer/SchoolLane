'use client';

import { useEffect, useRef, useState, type CSSProperties, type FormEvent, type ReactNode } from 'react';
import {
  ArrowDown,
  ArrowUp,
  BusFront,
  CalendarClock,
  ChevronDown,
  Lock,
  Pencil,
  Route as RouteIcon,
  School,
  Trash2,
  X,
} from 'lucide-react';
import { authorizedPost, failureText } from '../lib/api';
import { addClock, defaultSpeedKmh, journeyText, plannedMinutes, routeKm } from '../lib/eta';
import { dateInput, weekdayLabels, type Route, type Snapshot, type Stop, type Trip } from '../lib/model';
import { supabase } from '../lib/supabase';
import StopPicker from './stop-picker';

const colours: [string, string][] = [
  ['#335cde', 'Blue'],
  ['#138b77', 'Green'],
  ['#a65d15', 'Amber'],
  ['#784ac8', 'Violet'],
  ['#c2410c', 'Orange'],
  ['#be185d', 'Pink'],
  ['#0e7490', 'Teal'],
  ['#4d7c0f', 'Olive'],
];

type Saved = (next?: Snapshot, message?: string) => Promise<void>;

type Dialog =
  | { kind: 'route'; route: Route }
  | { kind: 'delete-route'; route: Route }
  | { kind: 'stop'; route: Route; stop: Stop }
  | { kind: 'delete-stop'; route: Route; stop: Stop };

// Routes & stops: pick a route, see its stops in order, open a stop to see who is picked up
// and dropped off there. Management can edit, reorder and delete stops and routes here.
export default function RouteManager({
  data,
  manager,
  working,
  act,
  onSaved,
}: {
  data: Snapshot;
  manager: boolean;
  working: string;
  act: (key: string, task: () => Promise<string | undefined>) => Promise<void>;
  onSaved: Saved;
}) {
  const routes = data.routes.filter((route) => !route.archived_at);
  const [selectedId, setSelectedId] = useState(routes[0]?.id ?? '');
  const [openStop, setOpenStop] = useState('');
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const route = routes.find((item) => item.id === selectedId) ?? routes[0];
  const [bus, setBus] = useState('');
  const today = dateInput();
  const busName = (id?: string | null) => data.vehicles.find((vehicle) => vehicle.id === id)?.label;
  const personName = (id?: string | null) => data.people.find((person) => person.id === id)?.name;
  // The trips on a route today, in departure order: which bus is out on it today.
  const todays = (target: Route) =>
    data.trips
      .filter((trip) => trip.route_id === target.id && trip.service_date === today && trip.status !== 'cancelled')
      .sort((a, b) => a.departure_time.localeCompare(b.departure_time));
  const statusText: Record<Trip['status'], string> = {
    scheduled: 'Scheduled',
    running: 'On the road',
    completed: 'Completed',
    cancelled: 'Cancelled',
  };

  if (!route)
    return (
      <section className="panel">
        <p className="empty-note">
          No routes yet. {manager ? 'Use Add route, then Add stop to build the first one.' : ''}
        </p>
      </section>
    );

  const schedules = data.schedules.filter((plan) => plan.route_id === route.id);
  const riders = data.schedule_riders.filter((rider) => schedules.some((plan) => plan.id === rider.schedule_id));
  const running = data.trips.find((trip) => trip.route_id === route.id && trip.status === 'running');
  const buses = (target: Route) =>
    [
      ...new Set(
        data.schedules
          .filter((plan) => plan.route_id === target.id)
          .map((plan) => data.vehicles.find((vehicle) => vehicle.id === plan.vehicle_id)?.label)
          .filter(Boolean),
      ),
    ] as string[];
  const studentName = (id: string) => data.students.find((student) => student.id === id);
  const className = (id?: string) => data.classes.find((item) => item.id === id)?.name ?? '';
  const scheduleLabel = (id: string) => schedules.find((plan) => plan.id === id)?.label ?? '';
  const lastStop = route.stops[route.stops.length - 1];
  const plan = plannedMinutes(route);

  // Redraw the road line after the stops change shape, if the route followed roads before.
  async function redraw(target: Route, message: string) {
    if (!target.path?.length) return message;
    try {
      await authorizedPost('/api/routes/path', { routeId: target.id });
      return `${message} The road route was redrawn.`;
    } catch {
      return `${message} Use Follow roads to redraw the road route.`;
    }
  }
  const move = (stop: Stop, step: -1 | 1) =>
    act('move' + stop.id, async () => {
      const result = await supabase!.rpc('move_stop', { target_stop: stop.id, new_position: stop.sequence + step });
      if (result.error) throw result.error;
      return redraw(route, `${stop.name} moved ${step < 0 ? 'up' : 'down'}.`);
    });

  return (
    <>
      <div className="route-picker" role="tablist" aria-label="Routes">
        {routes.map((item) => {
          const live = data.trips.some((trip) => trip.route_id === item.id && trip.status === 'running');
          const on = buses(item);
          const out = [...new Set(todays(item).map((trip) => busName(trip.vehicle_id)).filter(Boolean))];
          return (
            <button
              key={item.id}
              role="tab"
              aria-selected={item.id === route.id}
              className={`route-chip ${item.id === route.id ? 'active' : ''}`}
              style={{ '--route': item.color } as CSSProperties}
              onClick={() => {
                setSelectedId(item.id);
                setOpenStop('');
                setBus('');
              }}
            >
              <i className={live ? 'live' : ''} />
              <span>
                <strong>{item.name}</strong>
                <small>
                  {out.length
                    ? `Today: ${out.join(', ')}`
                    : busName(item.vehicle_id) ?? (on.length ? on.join(', ') : 'No bus yet')}{' '}
                  · {item.stops.length} stops
                </small>
              </span>
            </button>
          );
        })}
      </div>

      <section className="panel route-detail" style={{ '--route': route.color } as CSSProperties}>
        <div className="panel-heading">
          <span className="square-icon" style={{ color: route.color }}>
            <RouteIcon size={20} />
          </span>
          <div>
            <h2>{route.name}</h2>
            <p>
              {route.stops.length} stops · {new Set(riders.map((rider) => rider.student_id)).size} students ·{' '}
              {route.path?.length ? 'Follows roads' : 'Straight-line preview'}
              {journeyText(route) ? ` · ${journeyText(route)}` : ''}
            </p>
          </div>
          {manager && (
            <div className="route-actions">
              {route.stops.length >= 2 && (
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
                  {working === 'path' + route.id ? 'Building…' : route.path?.length ? 'Redraw roads' : 'Follow roads'}
                </button>
              )}
              <button className="secondary-button" disabled={!!working} onClick={() => setDialog({ kind: 'route', route })}>
                <Pencil size={15} /> Edit route
              </button>
              <button
                className="secondary-button danger-button"
                disabled={!!working || !!running}
                title={running ? 'A bus is running this route' : undefined}
                onClick={() => setDialog({ kind: 'delete-route', route })}
              >
                <Trash2 size={15} /> Delete
              </button>
            </div>
          )}
        </div>
        {running && manager && (
          <p className="route-lock" role="status">
            <Lock size={14} /> {data.vehicles.find((vehicle) => vehicle.id === running.vehicle_id)?.label ?? 'A bus'} is
            running this route. Stops can be renamed, but moving, reordering and deleting wait until the trip ends.
          </p>
        )}

        <div className="route-bus">
          <div>
            <h4>Fixed bus</h4>
            {manager ? (
              <form
                className="route-bus-form"
                onSubmit={(event) => {
                  event.preventDefault();
                  const chosen = bus || route.vehicle_id || '';
                  if (!chosen || chosen === route.vehicle_id) return;
                  void act('bus' + route.id, async () => {
                    const result = await supabase!.rpc('set_route_bus', { target_route: route.id, target_vehicle: chosen });
                    if (result.error) throw result.error;
                    setBus('');
                    const moved = Number(result.data) || 0;
                    return `${busName(chosen)} now runs ${route.name}.${moved ? ` ${moved} schedule${moved === 1 ? '' : 's'} and upcoming trips moved to it.` : ''}`;
                  });
                }}
              >
                <select
                  aria-label={`Fixed bus for ${route.name}`}
                  value={bus || route.vehicle_id || ''}
                  onChange={(event) => setBus(event.target.value)}
                >
                  {!route.vehicle_id && <option value="">Choose a bus…</option>}
                  {data.vehicles
                    .filter((vehicle) => vehicle.available || vehicle.id === route.vehicle_id)
                    .map((vehicle) => (
                      <option key={vehicle.id} value={vehicle.id}>
                        {vehicle.label} · {vehicle.plate} · {vehicle.seats} seats
                      </option>
                    ))}
                </select>
                <button
                  className="secondary-button"
                  disabled={!!working || !bus || bus === route.vehicle_id}
                >
                  {working === 'bus' + route.id ? 'Saving…' : route.vehicle_id ? 'Change bus' : 'Set bus'}
                </button>
              </form>
            ) : (
              <p>{busName(route.vehicle_id) ?? 'Not fixed'}</p>
            )}
            {manager && (
              <small>
                Used every day. Changing it moves this route’s schedules and upcoming trips to the new bus. For one
                day only, use Replace a vehicle.
              </small>
            )}
          </div>
          <div>
            <h4>Today</h4>
            {todays(route).length ? (
              <ul className="route-today">
                {todays(route).map((trip) => (
                  <li key={trip.id} className={trip.status}>
                    <BusFront size={15} aria-hidden="true" />
                    <span>
                      <strong>
                        {trip.departure_time.slice(0, 5)} · {busName(trip.vehicle_id) ?? 'Bus'}
                      </strong>
                      <small>
                        {[
                          statusText[trip.status],
                          personName(trip.driver_id) && `Driver ${personName(trip.driver_id)}`,
                          personName(trip.attendant_id) && `Attender ${personName(trip.attendant_id)}`,
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </small>
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p>No trip on this route today.</p>
            )}
          </div>
        </div>

        {!route.stops.length && <p className="empty-note">No stops yet. Use Add stop to add the first one.</p>}
        <ol className="stop-list">
          {route.stops.map((stop, index) => {
            const pickups = riders.filter((rider) => rider.pickup_stop_id === stop.id);
            const drops = riders.filter((rider) => rider.dropoff_stop_id === stop.id);
            const open = openStop === stop.id;
            const school = stop.id === lastStop?.id && drops.length > 0 && !pickups.length;
            const people = (list: typeof riders, title: string) =>
              !!list.length && (
                <div className="stop-students">
                  <h4>
                    {title} <small>{list.length}</small>
                  </h4>
                  <ul>
                    {list
                      .map((rider) => ({ rider, student: studentName(rider.student_id) }))
                      .sort(
                        (a, b) =>
                          className(a.student?.class_id).localeCompare(className(b.student?.class_id)) ||
                          (Number.parseInt(a.student?.roll_number ?? '', 10) || Infinity) -
                            (Number.parseInt(b.student?.roll_number ?? '', 10) || Infinity) ||
                          (a.student?.name ?? '').localeCompare(b.student?.name ?? ''),
                      )
                      .map(({ rider, student }) => (
                        <li key={rider.schedule_id + rider.student_id + title}>
                          <span>
                            <strong>{student?.name ?? 'Student'}</strong>
                            <small>
                              {[
                                className(student?.class_id),
                                student?.roll_number ? `Roll ${student.roll_number}` : '',
                                schedules.length > 1 ? scheduleLabel(rider.schedule_id) : '',
                              ]
                                .filter(Boolean)
                                .join(' · ')}
                            </small>
                          </span>
                          {manager && (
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
                                  return `${student?.name ?? 'Student'} removed from ${scheduleLabel(rider.schedule_id)}. Trips already created keep their roster.`;
                                })
                              }
                            >
                              Remove
                            </button>
                          )}
                        </li>
                      ))}
                  </ul>
                </div>
              );
            return (
              <li key={stop.id} className={open ? 'open' : ''}>
                <div className="stop-row">
                  <button
                    className="stop-main"
                    aria-expanded={open}
                    onClick={() => setOpenStop(open ? '' : stop.id)}
                  >
                    <span className="stop-number">{school ? <School size={14} /> : stop.sequence}</span>
                    <span>
                      <strong>{stop.name}</strong>
                      <small>
                        {pickups.length
                          ? `${pickups.length} pickup${pickups.length === 1 ? '' : 's'}`
                          : drops.length
                            ? ''
                            : 'No students'}
                        {pickups.length && drops.length ? ' · ' : ''}
                        {drops.length ? `${drops.length} drop-off${drops.length === 1 ? '' : 's'}` : ''}
                      </small>
                    </span>
                    {route.stops.length > 1 && (
                      <span
                        className={`stop-time ${stop.planned_minutes != null ? 'set' : ''}`}
                        title={
                          stop.planned_minutes != null
                            ? 'Set for this stop'
                            : 'Estimated from the journey time and distance'
                        }
                      >
                        {index === 0 ? 'Start' : `+${plan.get(stop.id) ?? 0} min`}
                      </span>
                    )}
                    <ChevronDown size={16} className="stop-chevron" aria-hidden="true" />
                  </button>
                  {manager && (
                    <span className="stop-tools">
                      <button
                        className="icon-button"
                        aria-label={`Move ${stop.name} up`}
                        title="Move up"
                        disabled={!!working || !!running || index === 0}
                        onClick={() => void move(stop, -1)}
                      >
                        <ArrowUp size={16} />
                      </button>
                      <button
                        className="icon-button"
                        aria-label={`Move ${stop.name} down`}
                        title="Move down"
                        disabled={!!working || !!running || index === route.stops.length - 1}
                        onClick={() => void move(stop, 1)}
                      >
                        <ArrowDown size={16} />
                      </button>
                      <button
                        className="icon-button"
                        aria-label={`Edit ${stop.name}`}
                        title="Edit stop"
                        disabled={!!working}
                        onClick={() => setDialog({ kind: 'stop', route, stop })}
                      >
                        <Pencil size={15} />
                      </button>
                      <button
                        className="icon-button"
                        aria-label={`Delete ${stop.name}`}
                        title="Delete stop"
                        disabled={!!working || !!running}
                        onClick={() => setDialog({ kind: 'delete-stop', route, stop })}
                      >
                        <Trash2 size={15} />
                      </button>
                    </span>
                  )}
                </div>
                {open && (
                  <div className="stop-detail">
                    {people(pickups, 'Picked up here')}
                    {people(drops, 'Dropped off here')}
                    {!pickups.length && !drops.length && (
                      <p className="empty-note">
                        No students use this stop on a weekly schedule.
                        {manager ? ' Use Add student to schedule to assign one.' : ''}
                      </p>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ol>

        <h3 className="subheading">
          <CalendarClock size={16} /> Weekly schedules on this route
        </h3>
        {schedules.map((schedule) => {
          const count = riders.filter((rider) => rider.schedule_id === schedule.id).length;
          return (
            <div className="directory-row" key={schedule.id}>
              <span className="square-icon blue">
                <BusFront size={18} />
              </span>
              <span>
                <strong>
                  {schedule.label}
                  {!schedule.active && <em className="paused-tag">Paused</em>}
                </strong>
                <small>
                  {data.vehicles.find((item) => item.id === schedule.vehicle_id)?.label ?? 'Vehicle'} ·{' '}
                  {schedule.departure_time.slice(0, 5)}
                  {lastStop && route.stops.length > 1
                    ? `–${addClock(schedule.departure_time, plan.get(lastStop.id) ?? 0)}`
                    : ''}{' '}
                  · {schedule.weekdays.map((day) => weekdayLabels[day - 1]).join(', ')}
                  {schedule.ends_on ? ` · until ${schedule.ends_on}` : ''} · {count} students
                </small>
              </span>
              {manager && (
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
              )}
            </div>
          );
        })}
        {!schedules.length && (
          <p className="empty-note">
            No weekly schedule uses this route yet.{manager ? ' Use Weekly schedule to add one.' : ''}
          </p>
        )}
      </section>

      {dialog?.kind === 'route' && (
        <RouteDialog
          route={dialog.route}
          onClose={() => setDialog(null)}
          onSaved={onSaved}
          save={async (name, color, journey) => {
            const result = await supabase!.rpc('update_route', {
              target_route: dialog.route.id,
              new_name: name,
              new_color: color,
            });
            if (result.error) throw result.error;
            if (journey !== (dialog.route.journey_minutes ?? null)) {
              const timing = await supabase!.rpc('set_route_journey', { target_route: dialog.route.id, minutes: journey });
              if (timing.error) throw timing.error;
            }
            return `${name} saved.`;
          }}
        />
      )}
      {dialog?.kind === 'stop' && (
        <StopDialog
          route={dialog.route}
          stop={dialog.stop}
          colors={Object.fromEntries(routes.map((item) => [item.id, item.color]))}
          running={!!running}
          onClose={() => setDialog(null)}
          estimate={plan.get(dialog.stop.id) ?? 0}
          first={dialog.stop.id === route.stops[0]?.id}
          save={async (name, lat, lng, minutes) => {
            const result = await supabase!.rpc('update_stop', {
              target_stop: dialog.stop.id,
              new_name: name,
              new_lat: lat,
              new_lng: lng,
            });
            if (result.error) throw result.error;
            if (minutes !== (dialog.stop.planned_minutes ?? null)) {
              const timing = await supabase!.rpc('set_stop_minutes', { target_stop: dialog.stop.id, minutes });
              if (timing.error) throw timing.error;
            }
            const moved = Math.abs(lat - dialog.stop.lat) > 1e-7 || Math.abs(lng - dialog.stop.lng) > 1e-7;
            return moved ? redraw(dialog.route, `${name} saved.`) : `${name} saved.`;
          }}
          onSaved={onSaved}
        />
      )}
      {dialog?.kind === 'delete-stop' && (
        <DeleteStopDialog
          route={dialog.route}
          stop={dialog.stop}
          students={new Set(riders.filter((r) => r.pickup_stop_id === dialog.stop.id || r.dropoff_stop_id === dialog.stop.id).map((r) => r.student_id)).size}
          onClose={() => setDialog(null)}
          onSaved={onSaved}
          remove={async (replacement) => {
            const result = await supabase!.rpc('delete_stop', {
              target_stop: dialog.stop.id,
              replacement_stop: replacement || null,
            });
            if (result.error) throw result.error;
            const moved = Number(result.data) || 0;
            const into = dialog.route.stops.find((stop) => stop.id === replacement)?.name;
            setOpenStop('');
            return redraw(
              dialog.route,
              `${dialog.stop.name} deleted.${moved && into ? ` ${moved} student${moved === 1 ? '' : 's'} moved to ${into}.` : ''}`,
            );
          }}
        />
      )}
      {dialog?.kind === 'delete-route' && (
        <DeleteRouteDialog
          route={dialog.route}
          data={data}
          onClose={() => setDialog(null)}
          onSaved={onSaved}
          remove={async () => {
            const result = await supabase!.rpc('delete_route', { target_route: dialog.route.id });
            if (result.error) throw result.error;
            setSelectedId('');
            return result.data === 'archived'
              ? `${dialog.route.name} deleted. Past trips still show it in their history.`
              : `${dialog.route.name} deleted.`;
          }}
        />
      )}
    </>
  );
}

// A modal dialog with a title, a close button and the app's dialog styles.
function Modal({
  title,
  busy,
  onClose,
  children,
}: {
  title: string;
  busy: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  return (
    <dialog
      ref={dialog}
      className="edit-dialog"
      aria-labelledby="route-dialog-title"
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onClose();
      }}
    >
      <div className="dialog-heading">
        <h2 id="route-dialog-title">{title}</h2>
        <button className="icon-button" disabled={busy} aria-label="Close" onClick={onClose}>
          <X size={21} />
        </button>
      </div>
      {children}
    </dialog>
  );
}

// Runs a dialog's save: shows its error inside the dialog, reloads and closes it when done.
function useSubmit(onSaved: Saved, onClose: () => void) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function run(task: () => Promise<string>) {
    if (busy) return;
    setBusy(true);
    setError('');
    let message: string;
    try {
      message = await task();
    } catch (failure) {
      setError(failureText(failure));
      setBusy(false);
      return;
    }
    onClose();
    await onSaved(undefined, message);
  }
  return { busy, error, run };
}

function RouteDialog({
  route,
  onClose,
  save,
  onSaved,
}: {
  route: Route;
  onClose: () => void;
  save: (name: string, color: string, journey: number | null) => Promise<string>;
  onSaved: Saved;
}) {
  const { busy, error, run } = useSubmit(onSaved, onClose);
  const [color, setColor] = useState(route.color);
  const length = route.stops.length > 1 ? routeKm(route) : 0;
  const estimate = plannedMinutes({ ...route, journey_minutes: null }).get(route.stops[route.stops.length - 1]?.id ?? '');
  const choices = colours.some(([value]) => value.toLowerCase() === route.color.toLowerCase())
    ? colours
    : [[route.color, 'Current'] as [string, string], ...colours];
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const name = String(form.get('name') ?? '').trim();
    const journey = String(form.get('journey') ?? '').trim();
    void run(() => save(name, color, journey ? Number(journey) : null));
  }
  return (
    <Modal title="Edit route" busy={busy} onClose={onClose}>
      <form className="form-stack" onSubmit={submit}>
        <label>
          Route name
          <input name="name" required maxLength={100} defaultValue={route.name} />
        </label>
        <label>
          Journey time, first stop to last (minutes)
          <input
            name="journey"
            type="number"
            min={1}
            max={240}
            defaultValue={route.journey_minutes ?? ''}
            placeholder={estimate ? `About ${estimate} min if left empty` : 'e.g. 35'}
          />
        </label>
        <p className="form-hint">
          {length
            ? `This route is ${length.toFixed(1)} km${route.path?.length ? ' along the roads' : ' (estimated road distance)'}. `
            : ''}
          Average speed = route length ÷ this time, and every arrival time is kilometres ÷ that speed. Left
          empty, {defaultSpeedKmh} km/h is used.
        </p>
        <fieldset className="colour-choices">
          <legend>Route colour (also the colour of its bus and stops on the map)</legend>
          {choices.map(([value, caption]) => (
            <label key={value} title={caption} style={{ '--swatch': value } as CSSProperties}>
              <input
                type="radio"
                name="color"
                value={value}
                checked={color.toLowerCase() === value.toLowerCase()}
                onChange={() => setColor(value)}
              />
              <span aria-hidden="true" />
              <span className="sr-only">{caption}</span>
            </label>
          ))}
        </fieldset>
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
            {busy ? 'Saving…' : 'Save'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function StopDialog({
  route,
  stop,
  colors,
  running,
  estimate,
  first,
  onClose,
  save,
  onSaved,
}: {
  route: Route;
  stop: Stop;
  colors: Record<string, string>;
  running: boolean;
  estimate: number;
  first: boolean;
  onClose: () => void;
  save: (name: string, lat: number, lng: number, minutes: number | null) => Promise<string>;
  onSaved: Saved;
}) {
  const { busy, error, run } = useSubmit(onSaved, onClose);
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const minutes = String(form.get('minutes') ?? '').trim();
    void run(() =>
      save(
        String(form.get('name') ?? '').trim(),
        Number(form.get('lat')),
        Number(form.get('lng')),
        minutes ? Number(minutes) : null,
      ),
    );
  }
  return (
    <Modal title={`Edit stop ${stop.sequence} · ${route.name}`} busy={busy} onClose={onClose}>
      <form className="form-stack" onSubmit={submit}>
        <label>
          Stop name
          <input name="name" required maxLength={100} defaultValue={stop.name} />
        </label>
        {!first && (
          <label>
            Minutes after the bus leaves
            <input
              name="minutes"
              type="number"
              min={0}
              max={240}
              defaultValue={stop.planned_minutes ?? ''}
              placeholder={`Estimated: ${estimate} min`}
            />
          </label>
        )}
        {running && (
          <p className="form-hint">A bus is running this route: you can rename the stop now and move it after the trip.</p>
        )}
        <StopPicker nearby={route.stops} colors={colors} initial={{ lat: stop.lat, lng: stop.lng }} />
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
            {busy ? 'Saving…' : 'Save stop'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function DeleteStopDialog({
  route,
  stop,
  students,
  onClose,
  onSaved,
  remove,
}: {
  route: Route;
  stop: Stop;
  students: number;
  onClose: () => void;
  onSaved: Saved;
  remove: (replacement: string) => Promise<string>;
}) {
  const { busy, error, run } = useSubmit(onSaved, onClose);
  const others = route.stops.filter((item) => item.id !== stop.id);
  // The neighbour before it (or after it, for the first stop) is the usual replacement.
  const index = route.stops.findIndex((item) => item.id === stop.id);
  const neighbour = route.stops[index - 1] ?? route.stops[index + 1];
  const [replacement, setReplacement] = useState(neighbour?.id ?? '');
  return (
    <Modal title={`Delete ${stop.name}?`} busy={busy} onClose={onClose}>
      <form
        className="form-stack"
        onSubmit={(event) => {
          event.preventDefault();
          void run(() => remove(replacement));
        }}
      >
        <p>
          {students
            ? `${students} student${students === 1 ? ' uses' : 's use'} this stop on a weekly schedule.`
            : 'No students use this stop on a weekly schedule.'}{' '}
          The other stops keep their order and are renumbered.
        </p>
        {others.length > 0 && (
          <label>
            Move its students and trip records to
            <select value={replacement} onChange={(event) => setReplacement(event.target.value)} required={students > 0}>
              {students === 0 && <option value="">Nowhere (only if nothing uses it)</option>}
              {others.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.sequence}. {item.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <p className="form-hint">
          A student’s pickup must stay before their drop-off, so moving them onto the school stop (or past it) is refused.
        </p>
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <div className="dialog-actions">
          <button className="secondary-button" type="button" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button className="primary-button danger-fill" disabled={busy}>
            {busy ? 'Deleting…' : 'Delete stop'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function DeleteRouteDialog({
  route,
  data,
  onClose,
  onSaved,
  remove,
}: {
  route: Route;
  data: Snapshot;
  onClose: () => void;
  onSaved: Saved;
  remove: () => Promise<string>;
}) {
  const { busy, error, run } = useSubmit(onSaved, onClose);
  const [typed, setTyped] = useState('');
  const schedules = data.schedules.filter((plan) => plan.route_id === route.id);
  const students = new Set(
    data.schedule_riders
      .filter((rider) => schedules.some((plan) => plan.id === rider.schedule_id))
      .map((rider) => rider.student_id),
  ).size;
  const upcoming = data.trips.filter((trip) => trip.route_id === route.id && trip.status === 'scheduled').length;
  const history = data.trips.some((trip) => trip.route_id === route.id && trip.status !== 'scheduled');
  const facts = [
    schedules.length && `${schedules.length} weekly schedule${schedules.length === 1 ? '' : 's'}`,
    upcoming && `${upcoming} upcoming trip${upcoming === 1 ? '' : 's'}`,
    students && `the bus assignments of ${students} student${students === 1 ? '' : 's'}`,
  ].filter(Boolean);
  return (
    <Modal title={`Delete ${route.name}?`} busy={busy} onClose={onClose}>
      <form
        className="form-stack"
        onSubmit={(event) => {
          event.preventDefault();
          void run(remove);
        }}
      >
        <p>
          {facts.length ? `This also removes ${facts.join(', ')}.` : 'Nothing else uses this route.'} Students
          and parents themselves are not deleted.
        </p>
        {history && (
          <p className="form-hint">Finished trips keep this route in their history; it disappears everywhere else.</p>
        )}
        <label>
          Type the route name to confirm
          <input value={typed} onChange={(event) => setTyped(event.target.value)} placeholder={route.name} autoComplete="off" />
        </label>
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <div className="dialog-actions">
          <button className="secondary-button" type="button" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button className="primary-button danger-fill" disabled={busy || typed.trim() !== route.name.trim()}>
            {busy ? 'Deleting…' : 'Delete route'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
