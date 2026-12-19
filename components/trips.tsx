import type { ReactNode } from 'react';
import { ArrowDown, ArrowRight, BusFront, Check, Clock3, MapPin, Radio, Users } from 'lucide-react';
import { trackingText, type Rider, type Snapshot, type Trip } from '../lib/model';

export function Status({ status }: { status: string }) {
  const names: Record<string, string> = {
    running: 'On trip',
    scheduled: 'Scheduled',
    completed: 'Completed',
    cancelled: 'Cancelled',
    available: 'Available',
    unavailable: 'Out of service',
    expected: 'Expected',
    boarded: 'Boarded',
    dropped_off: 'Dropped off',
    absent: 'Absent',
  };
  const theme = ['running', 'available', 'boarded', 'dropped_off'].includes(status)
    ? 'green'
    : status === 'cancelled'
      ? 'red'
      : status === 'scheduled'
        ? 'blue'
        : 'gray';
  return (
    <span className={`status ${theme}`}>
      <i />
      {names[status] || status}
    </span>
  );
}

export function TripDetails({
  trip,
  data,
  onRider,
  onTrip,
  onAdvance,
  onHome,
  now,
  canDropOff = true,
  gpsControl,
}: {
  trip?: Trip;
  data: Snapshot;
  now: number;
  onRider?: (rider: Rider, status: Rider['status']) => Promise<void>;
  onTrip?: (trip: Trip, status: Trip['status']) => Promise<void>;
  onAdvance?: (trip: Trip) => Promise<void>;
  onHome?: (rider: Rider) => Promise<void>;
  canDropOff?: boolean;
  gpsControl?: ReactNode;
}) {
  if (!trip)
    return (
      <section className="panel trip-panel">
        <div className="panel-heading">
          <h2>Trip details</h2>
        </div>
        <p className="empty-note">Select a trip to see its stops and roster.</p>
      </section>
    );
  const vehicle = data.vehicles.find((item) => item.id === trip.vehicle_id);
  const route = data.routes.find((item) => item.id === trip.route_id);
  const stops = route?.stops ?? [];
  const nextIndex = stops.findIndex((item) => item.id === trip.next_stop_id);
  const position = data.positions.find((item) => item.trip_id === trip.id);
  const riders = data.riders.filter((item) => item.trip_id === trip.id);
  return (
    <section className="panel trip-panel">
      <div className="panel-heading">
        <div>
          <h2>{vehicle?.label ?? 'Assigned vehicle'}</h2>
          <p>{route?.name ?? trip.label}</p>
        </div>
        <Status status={trip.status} />
      </div>
      <div className="trip-timing">
        <span>
          <Radio size={15} />
          {trip.status === 'running' ? trackingText(position, now) : 'Departure scheduled'}
        </span>
        <span>
          <Clock3 size={15} />
          {trip.eta_minutes != null ? `ETA ${trip.eta_minutes} min` : trip.departure_time.slice(0, 5)}
        </span>
      </div>
      <ol className="timeline">
        {stops.map((stop, index) => {
          const complete =
            trip.status === 'completed' ||
            (trip.status === 'running' && (nextIndex < 0 || index < nextIndex));
          const next = trip.status !== 'completed' && index === nextIndex;
          return (
            <li key={stop.id} className={next ? 'next-stop' : ''}>
              <span className={`stop-point ${complete ? 'complete' : ''}`}>
                {complete ? <Check size={12} /> : next ? <MapPin size={13} /> : null}
              </span>
              <div>
                <strong>{stop.name}</strong>
                <small>{complete ? 'Passed' : next ? 'Next stop' : 'Upcoming'}</small>
              </div>
            </li>
          );
        })}
      </ol>
      {gpsControl}
      {!stops.length && <p className="empty-note">No stops added to this route.</p>}
      {onTrip && (trip.status === 'scheduled' || trip.status === 'running') && (
        <div className="trip-actions">
          {onAdvance && trip.status === 'running' && trip.next_stop_id && (
            <button className="secondary-button" onClick={() => void onAdvance(trip)}>
              <Check size={15} /> Mark stop passed
            </button>
          )}
          <button
            className="secondary-button"
            onClick={() => void onTrip(trip, trip.status === 'scheduled' ? 'running' : 'completed')}
          >
            {trip.status === 'scheduled' ? 'Start trip' : 'Complete trip'} <ArrowRight size={15} />
          </button>
        </div>
      )}
      {!!riders.length && (
        <div className="riders">
          <h3>
            <Users size={17} /> Trip roster
          </h3>
          {riders.map((rider) => (
            <div className="rider" key={rider.id}>
              <div>
                <strong>
                  {data.students.find((item) => item.id === rider.student_id)?.name ??
                    'Assigned student'}
                </strong>
                <small>
                  {stops.find((item) => item.id === rider.dropoff_stop_id)?.name ?? 'Assigned stop'}
                </small>
              </div>
              <div>
                <Status status={rider.status} />
                {rider.home_confirmed_at && <small>Home arrival confirmed</small>}
                {onHome && rider.status === 'dropped_off' && !rider.home_confirmed_at && (
                  <div>
                    <button className="plain-button" onClick={() => void onHome(rider)}>
                      Confirm home arrival
                    </button>
                  </div>
                )}
                {onRider &&
                  (rider.status === 'expected' ||
                    (canDropOff && rider.status === 'boarded' && trip.status === 'running')) && (
                    <div className="rider-actions">
                      {rider.status === 'expected' && (
                        <button className="plain-button" onClick={() => void onRider(rider, 'absent')}>
                          Absent
                        </button>
                      )}
                      <button
                        className="plain-button"
                        onClick={() =>
                          void onRider(rider, rider.status === 'expected' ? 'boarded' : 'dropped_off')
                        }
                      >
                        {rider.status === 'expected' ? 'Boarded' : 'Confirm drop-off'}
                      </button>
                    </div>
                  )}
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

export function FleetList({
  data,
  selected,
  onSelect,
}: {
  data: Snapshot;
  selected?: string;
  onSelect: (id: string) => void;
}) {
  return (
    <div className="fleet-list">
      {!data.vehicles.length && <p className="empty-note">There are no vehicles to display.</p>}
      {data.vehicles.map((vehicle) => {
        const trips = data.trips.filter((item) => item.vehicle_id === vehicle.id);
        const trip =
          trips.find((item) => item.status === 'running') ??
          trips.find((item) => item.status === 'scheduled') ??
          trips[0];
        const route = data.routes.find((item) => item.id === trip?.route_id);
        const status =
          trip?.status === 'running' || trip?.status === 'scheduled'
            ? trip.status
            : vehicle.available
              ? 'available'
              : 'unavailable';
        return (
          <button
            key={vehicle.id}
            type="button"
            className={`fleet-item ${trip?.id === selected ? 'active' : ''}`}
            onClick={() => {
              if (trip) onSelect(trip.id);
            }}
            disabled={!trip}
          >
            <span className="square-icon blue">
              <BusFront size={19} />
            </span>
            <span className="fleet-item-name">
              <strong>{vehicle.label}</strong>
              <small>{route?.name ?? vehicle.plate}</small>
            </span>
            <Status status={status} />
          </button>
        );
      })}
    </div>
  );
}

export function TripTable({
  data,
  onSelect,
  today,
}: {
  data: Snapshot;
  onSelect: (id: string) => void;
  today?: string;
}) {
  const trips = today ? data.trips.filter((trip) => trip.service_date === today) : data.trips;
  return (
    <div className="table-scroll">
      <table className="trip-table">
        <thead>
          <tr>
            <th>
              Vehicle <ArrowDown size={12} />
            </th>
            <th>Route</th>
            <th>Departure</th>
            <th>Next stop</th>
            <th>Status</th>
            <th>
              <span className="sr-only">Open trip</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {trips.map((trip) => {
            const route = data.routes.find((item) => item.id === trip.route_id);
            return (
              <tr key={trip.id}>
                <td>
                  <span className="cell-vehicle">
                    <BusFront size={18} />
                    {data.vehicles.find((item) => item.id === trip.vehicle_id)?.label ?? 'Vehicle'}
                  </span>
                </td>
                <td>{route?.name ?? trip.label}</td>
                <td>{trip.departure_time.slice(0, 5)}</td>
                <td>{route?.stops.find((item) => item.id === trip.next_stop_id)?.name ?? '—'}</td>
                <td>
                  <Status status={trip.status} />
                </td>
                <td>
                  <button
                    className="icon-button table-action"
                    aria-label={`Open ${trip.label}`}
                    onClick={() => onSelect(trip.id)}
                  >
                    <ArrowRight size={17} />
                  </button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {!trips.length && <p className="empty-note">No trips scheduled.</p>}
    </div>
  );
}
