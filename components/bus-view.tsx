'use client';

import { useEffect, useRef, type CSSProperties } from 'react';
import { BusFront, CalendarClock, MapPin, Radio, Route as RouteIcon, UsersRound, X } from 'lucide-react';
import { addClock, journeyText, plannedMinutes, stopEta } from '../lib/eta';
import { dateInput, trackingText, weekdayLabels, type Snapshot, type Trip } from '../lib/model';
import { Status } from './trips';

// Everything about one bus for management: its usual crew, the routes it runs, what it is doing
// right now, today's trips and its weekly schedules with student counts.
export default function BusView({
  vehicleId,
  data,
  now,
  onClose,
  onMonitor,
}: {
  vehicleId: string;
  data: Snapshot;
  now: number;
  onClose: () => void;
  // Opens the bus on Live fleet, following it on the map.
  onMonitor?: (vehicleId: string) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  const bus = data.vehicles.find((item) => item.id === vehicleId);
  if (!bus) return null;
  const today = dateInput();
  const person = (id?: string | null) => data.people.find((item) => item.id === id)?.name;
  const routeOf = (id: string) => data.routes.find((item) => item.id === id);
  const schedules = data.schedules.filter((item) => item.vehicle_id === bus.id);
  const fixedRoutes = data.routes.filter((item) => item.vehicle_id === bus.id && !item.archived_at);
  const trips = data.trips.filter((item) => item.vehicle_id === bus.id);
  const running = trips.find((item) => item.status === 'running');
  const todays = trips
    .filter((item) => item.service_date === today && item.status !== 'cancelled')
    .sort((a, b) => a.departure_time.localeCompare(b.departure_time));
  const later = trips
    .filter((item) => item.service_date > today && item.status === 'scheduled')
    .sort((a, b) => (a.service_date + a.departure_time).localeCompare(b.service_date + b.departure_time));
  const upcoming = later.length;
  const scheduleStudents = (id: string) => data.schedule_riders.filter((item) => item.schedule_id === id).length;
  const tripStudents = (trip: Trip) => data.riders.filter((item) => item.trip_id === trip.id);
  const tracker = data.trackers.find((item) => item.vehicle_id === bus.id);

  // Usual crew: whoever is on most of this bus's active schedules.
  const usual = (key: 'driver_id' | 'attendant_id') => {
    const counts = new Map<string, number>();
    for (const plan of schedules.filter((item) => item.active))
      if (plan[key]) counts.set(plan[key]!, (counts.get(plan[key]!) ?? 0) + 1);
    const top = [...counts].sort((a, b) => b[1] - a[1])[0]?.[0];
    return person(top);
  };
  // Crew shown: the current trip, else the next trip today, else the next trip on a later day.
  const crewNow = running ?? todays.find((item) => item.status === 'scheduled') ?? later[0];
  const crewNote = running
    ? 'On the current trip'
    : crewNow && crewNow.service_date === today
      ? 'On the next trip today'
      : crewNow
        ? `On the next trip, ${new Date(crewNow.service_date + 'T12:00:00').toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' })}`
        : 'Usual crew from the weekly schedules';
  const driver = person(crewNow?.driver_id) ?? usual('driver_id');
  const attender = person(crewNow?.attendant_id) ?? usual('attendant_id');
  // Most students on one run: across active weekly schedules and the trips already created.
  const busiest = Math.max(
    0,
    ...schedules.filter((item) => item.active).map((item) => scheduleStudents(item.id)),
    ...[...todays, ...later].map((trip) => tripStudents(trip).length),
  );

  const live = running && (() => {
    const route = routeOf(running.route_id);
    const next = route?.stops.find((stop) => stop.id === running.next_stop_id);
    const position = data.positions.find((item) => item.trip_id === running.id);
    const riders = tripStudents(running);
    return {
      route,
      next,
      position,
      eta: next ? stopEta(running, route, next.id, position, now) : null,
      onBoard: riders.filter((item) => item.status === 'boarded').length,
      waiting: riders.filter((item) => item.status === 'expected').length,
    };
  })();

  return (
    <dialog
      ref={dialog}
      className="edit-dialog bus-view"
      aria-labelledby="bus-view-title"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <div className="dialog-heading">
        <h2 id="bus-view-title">
          <BusFront size={20} /> {bus.label} <small>{bus.plate}</small>
        </h2>
        <button className="icon-button" aria-label="Close" onClick={onClose}>
          <X size={21} />
        </button>
      </div>

      <div className="class-summary bus-summary">
        <div>
          <small>Driver</small>
          <strong>{driver ?? 'Not assigned'}</strong>
          <span>{crewNote}</span>
        </div>
        <div>
          <small>Attender</small>
          <strong>{attender ?? 'Not assigned'}</strong>
          <span>{crewNote}</span>
        </div>
        <div>
          <small>Seats</small>
          <strong>
            {busiest} / {bus.seats}
          </strong>
          <span className={busiest > bus.seats ? 'warn' : ''}>
            {busiest > bus.seats ? 'Over capacity' : 'Most students on one trip'}
          </span>
        </div>
        <div>
          <small>Status</small>
          <strong>{running ? 'On the road' : bus.available ? 'Available' : 'Out of service'}</strong>
          <span>{tracker ? 'GPS tracker fitted' : 'Phone GPS only'}</span>
        </div>
      </div>

      {live && (
        <section className="bus-live" style={{ '--route': live.route?.color ?? '#335cde' } as CSSProperties}>
          <h3>
            <Radio size={16} /> Right now
          </h3>
          <p>
            <strong>{live.route?.name ?? running!.label}</strong> · {trackingText(live.position, now)}
          </p>
          <p>
            <MapPin size={14} aria-hidden="true" /> Next stop <strong>{live.next?.name ?? '—'}</strong>
            {live.eta?.minutes != null ? ` in about ${live.eta.minutes} min (${live.eta.at})` : ''} ·{' '}
            {live.onBoard} on board · {live.waiting} still to pick up
          </p>
          {onMonitor && (
            <button className="secondary-button" onClick={() => onMonitor(bus.id)}>
              <Radio size={15} /> Watch on Live fleet
            </button>
          )}
        </section>
      )}

      <h3 className="subheading">
        <RouteIcon size={16} /> Routes
      </h3>
      {fixedRoutes.length ? (
        fixedRoutes.map((route) => (
          <div className="directory-row" key={route.id}>
            <span className="route-dot" style={{ background: route.color }} aria-hidden="true" />
            <span>
              <strong>{route.name}</strong>
              <small>
                Fixed bus · {route.stops.length} stops
                {journeyText(route) ? ` · ${journeyText(route)}` : ''}
              </small>
            </span>
          </div>
        ))
      ) : (
        <p className="empty-note">
          Not the fixed bus of any route.
          {schedules.length ? ' It runs the routes in its schedules below.' : ''}
        </p>
      )}

      <h3 className="subheading">
        <BusFront size={16} /> Today
      </h3>
      {todays.length ? (
        <div className="table-scroll">
          <table className="trip-table bus-table">
            <thead>
              <tr>
                <th>Time</th>
                <th>Route</th>
                <th>Driver</th>
                <th>Attender</th>
                <th>Students</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {todays.map((trip) => {
                const route = routeOf(trip.route_id);
                const last = route?.stops[route.stops.length - 1];
                const end = route && last ? plannedMinutes(route).get(last.id) : undefined;
                return (
                  <tr key={trip.id}>
                    <td>
                      {trip.departure_time.slice(0, 5)}
                      {end != null ? `–${addClock(trip.departure_time, end)}` : ''}
                    </td>
                    <td>{route?.name ?? trip.label}</td>
                    <td>{person(trip.driver_id) ?? <span className="warn">None</span>}</td>
                    <td>{person(trip.attendant_id) ?? <span className="muted">None</span>}</td>
                    <td>{tripStudents(trip).length}</td>
                    <td>
                      <Status status={trip.status} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="empty-note">
          No trips today.
          {later[0]
            ? ` Next: ${new Date(later[0].service_date + 'T12:00:00').toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' })} ${later[0].departure_time.slice(0, 5)} on ${routeOf(later[0].route_id)?.name ?? later[0].label}, ${tripStudents(later[0]).length} students. ${upcoming} upcoming in all.`
            : ''}
        </p>
      )}

      <h3 className="subheading">
        <CalendarClock size={16} /> Weekly schedules
      </h3>
      {schedules.map((plan) => (
        <div className="directory-row" key={plan.id}>
          <span
            className="route-dot"
            style={{ background: routeOf(plan.route_id)?.color ?? '#999' }}
            aria-hidden="true"
          />
          <span>
            <strong>
              {plan.label}
              {!plan.active && <em className="paused-tag">Paused</em>}
            </strong>
            <small>
              {[
                routeOf(plan.route_id)?.name,
                plan.departure_time.slice(0, 5),
                plan.weekdays.map((day) => weekdayLabels[day - 1]).join(', '),
                `Driver ${person(plan.driver_id) ?? 'not set'}`,
                `Attender ${person(plan.attendant_id) ?? 'not set'}`,
              ]
                .filter(Boolean)
                .join(' · ')}
            </small>
          </span>
          <small className="bus-count">
            <UsersRound size={14} aria-hidden="true" /> {scheduleStudents(plan.id)}
          </small>
        </div>
      ))}
      {!schedules.length && <p className="empty-note">No weekly schedule uses this bus.</p>}

      <div className="dialog-actions">
        <button className="secondary-button" type="button" onClick={onClose}>
          Close
        </button>
      </div>
    </dialog>
  );
}
