import { useState, type ReactNode } from 'react';
import { ArrowDown, ArrowRight, BusFront, Check, Clock3, Info, MapPin, Radio, Users, X } from 'lucide-react';
import { lateText, stopEta } from '../lib/eta';
import { stopPassed, trackingText, type Rider, type Snapshot, type Stop, type Trip } from '../lib/model';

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
  onStop,
  onHome,
  now,
  canDropOff = true,
  gpsControl,
  picker,
  family = false,
  emptyText = 'Select a trip to see its stops and roster.',
}: {
  trip?: Trip;
  data: Snapshot;
  now: number;
  onRider?: (rider: Rider, status: Rider['status']) => Promise<void>;
  onTrip?: (trip: Trip, status: Trip['status']) => Promise<void>;
  onStop?: (trip: Trip, stop: Stop, held: string[]) => Promise<boolean>;
  onHome?: (rider: Rider) => Promise<void>;
  canDropOff?: boolean;
  gpsControl?: ReactNode;
  // Shown above the trip, e.g. the bus picker on Live fleet.
  picker?: ReactNode;
  // Parent view: show when the bus reaches each of their children's stops.
  family?: boolean;
  emptyText?: string;
}) {
  if (!trip)
    return (
      <section className="panel trip-panel">
        {picker}
        <div className="panel-heading">
          <h2>Trip details</h2>
        </div>
        <p className="empty-note">{emptyText}</p>
      </section>
    );
  const vehicle = data.vehicles.find((item) => item.id === trip.vehicle_id);
  const route = data.routes.find((item) => item.id === trip.route_id);
  const stops = route?.stops ?? [];
  const nextIndex = stops.findIndex((item) => item.id === trip.next_stop_id);
  const position = data.positions.find((item) => item.trip_id === trip.id);
  const riders = data.riders.filter((item) => item.trip_id === trip.id);
  const onBoard = riders.filter((item) => item.status === 'boarded');
  const nameOf = (rider: Rider) =>
    data.students.find((item) => item.id === rider.student_id)?.name ?? 'Assigned student';
  // The attendant checks the next stop. Students kept on board past their stop
  // are listed in a warning and dropped off from the roster.
  const checkStop = trip.status === 'running' && nextIndex >= 0 ? stops[nextIndex] : undefined;
  const overdue = onBoard.filter((item) => stopPassed(trip, item.dropoff_stop_id, route));
  const eta = (stopId: string) => stopEta(trip, route, stopId, position, now);
  // For a parent: each child's next stop on this trip (pickup while waiting, drop-off on board).
  const arrivals = family
    ? riders
        .filter((item) => item.status === 'expected' || item.status === 'boarded')
        .map((item) => {
          const pickup = item.status === 'expected';
          const stopId = pickup ? item.pickup_stop_id : item.dropoff_stop_id;
          return {
            rider: item,
            pickup,
            stop: stops.find((stop) => stop.id === stopId),
            time: eta(stopId),
          };
        })
        .filter((item) => item.stop && item.time && !item.time.passed)
    : [];
  return (
    <section className="panel trip-panel">
      {picker}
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
          {trip.status === 'running' && nextIndex >= 0 && eta(stops[nextIndex].id)?.minutes != null
            ? `Next stop in ${eta(stops[nextIndex].id)!.minutes} min`
            : `Leaves ${trip.departure_time.slice(0, 5)}`}
        </span>
      </div>
      {arrivals.map(({ rider, pickup, stop, time }) => (
        <div className="family-eta" key={rider.id} role="status">
          <Clock3 size={18} aria-hidden="true" />
          <div>
            <strong>
              {nameOf(rider)} · {pickup ? 'pickup' : 'drop-off'} at {stop!.name}
            </strong>
            {time!.minutes != null ? (
              <span>
                Bus arrives in about <b>{time!.minutes < 1 ? 'under a minute' : `${time!.minutes} min`}</b> ·{' '}
                {time!.km != null ? `${time!.km} km away · ` : ''}
                {time!.at}
                {lateText(time!.late) && <em className={(time!.late ?? 0) > 2 ? 'late' : ''}> · {lateText(time!.late)}</em>}
              </span>
            ) : (
              <span>
                Planned {pickup ? 'pickup' : 'arrival'} at <b>{time!.planned}</b>
                {trip.status === 'running' ? ' · waiting for the bus GPS' : ''}
              </span>
            )}
          </div>
        </div>
      ))}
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
                <small>
                  {(() => {
                    if (complete) return 'Passed';
                    const time = eta(stop.id);
                    const label = next ? 'Next stop' : 'Upcoming';
                    if (!time) return label;
                    if (time.minutes != null)
                      return `${label} · about ${time.at} (in ${time.minutes} min)`;
                    return `${label} · planned ${time.planned}`;
                  })()}
                </small>
              </div>
            </li>
          );
        })}
      </ol>
      {gpsControl}
      {!stops.length && <p className="empty-note">No stops added to this route.</p>}
      {onStop && checkStop && (
        <StopCheck
          key={checkStop.id + riders.map((item) => item.status).join('')}
          stop={checkStop}
          onBoard={onBoard.length}
          boarding={riders.filter((item) => item.pickup_stop_id === checkStop.id && item.status === 'expected')}
          leaving={riders.filter((item) => item.dropoff_stop_id === checkStop.id && item.status === 'boarded')}
          nameOf={nameOf}
          onConfirm={(held) => onStop(trip, checkStop, held)}
        />
      )}
      {onTrip && (trip.status === 'scheduled' || trip.status === 'running') && (
        <>
          {trip.status === 'running' && overdue.length > 0 && (
            <p className="onboard-warning" role="alert">
              {overdue.length} {overdue.length === 1 ? 'student is' : 'students are'} still on board after
              their stop: {overdue.map(nameOf).join(', ')}. Confirm their drop-off in the roster before
              completing the trip.
            </p>
          )}
          <div className="trip-actions">
            <button
              className="secondary-button"
              disabled={trip.status === 'running' && onBoard.length > 0}
              title={
                trip.status === 'running' && onBoard.length > 0
                  ? 'Every student must be dropped off first'
                  : undefined
              }
              onClick={() => void onTrip(trip, trip.status === 'scheduled' ? 'running' : 'completed')}
            >
              {trip.status === 'scheduled' ? 'Start trip' : 'Complete trip'} <ArrowRight size={15} />
            </button>
          </div>
        </>
      )}
      {!!riders.length && (
        <Roster
          key={trip.id}
          trip={trip}
          data={data}
          riders={riders}
          stops={stops}
          nextStopId={checkStop?.id}
          canDropOff={canDropOff}
          onRider={onRider}
          onHome={onHome}
        />
      )}
    </section>
  );
}

function StopCheck({
  stop,
  onBoard,
  boarding,
  leaving,
  nameOf,
  onConfirm,
}: {
  stop: Stop;
  onBoard: number;
  boarding: Rider[];
  leaving: Rider[];
  nameOf: (rider: Rider) => string;
  onConfirm: (held: string[]) => Promise<boolean>;
}) {
  const [editing, setEditing] = useState(false);
  const [held, setHeld] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const total = boarding.length + leaving.length;
  const on = boarding.filter((item) => !held.includes(item.id)).length;
  const off = leaving.filter((item) => !held.includes(item.id)).length;

  const parts = [
    boarding.length ? `${editing ? on : `All ${boarding.length}`} boarded` : '',
    leaving.length ? `${editing ? off : `All ${leaving.length}`} dropped off` : '',
  ].filter(Boolean);
  const label = !total ? 'Continue to next stop' : (editing ? 'Confirm ' : '') + parts.join(' · ');

  async function confirm() {
    setBusy(true);
    const done = await onConfirm(editing ? held : []);
    setBusy(false);
    if (done) {
      setEditing(false);
      setHeld([]);
    }
  }

  const group = (title: string, items: Rider[], missing: string) =>
    !!items.length && (
      <div className="stop-check-group">
        <h4>
          {title} <span>{items.length}</span>
        </h4>
        <div className="stop-check-chips">
          {items.map((item) => {
            const out = held.includes(item.id);
            return (
              <button
                key={item.id}
                type="button"
                className={`stop-chip ${out ? 'held' : ''}`}
                disabled={!editing || busy}
                aria-pressed={!out}
                title={out ? missing : undefined}
                onClick={() =>
                  setHeld((current) =>
                    out ? current.filter((id) => id !== item.id) : [...current, item.id],
                  )
                }
              >
                {out ? <X size={13} /> : <Check size={13} />}
                {nameOf(item)}
              </button>
            );
          })}
        </div>
      </div>
    );

  return (
    <div className="stop-check">
      <div className="stop-check-head">
        <div>
          <small>Stop check</small>
          <strong>{stop.name}</strong>
        </div>
        <span className="onboard-badge">
          <Users size={14} /> On board {onBoard}
        </span>
      </div>
      {group('Board here', boarding, 'Will be marked absent')}
      {group('Get off here', leaving, 'Stays on board')}
      {!total && <p className="form-hint">No students board or get off at this stop.</p>}
      {editing && (
        <p className="form-hint">
          Untick anyone who did not board or did not get off. Missing pickups are marked absent; students
          who stay on stay on board.
        </p>
      )}
      <div className="stop-check-actions">
        <button className="primary-button" disabled={busy} onClick={() => void confirm()}>
          <Check size={16} /> {busy ? 'Saving…' : label}
        </button>
        {total > 0 && (
          <button
            className="secondary-button"
            disabled={busy}
            onClick={() => {
              setEditing(!editing);
              setHeld([]);
            }}
          >
            {editing ? 'Cancel' : 'Not all'}
          </button>
        )}
      </div>
    </div>
  );
}

export function FleetList({
  data,
  selected,
  onSelect,
  onDetails,
}: {
  data: Snapshot;
  selected?: string;
  onSelect: (id: string) => void;
  // Management: opens the bus details (crew, routes, schedules).
  onDetails?: (vehicleId: string) => void;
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
        const item = (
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
        if (!onDetails) return item;
        return (
          <div className="fleet-row" key={vehicle.id}>
            {item}
            <button
              type="button"
              className="icon-button"
              aria-label={`${vehicle.label} details: driver, attender and routes`}
              title="Driver, attender & routes"
              onClick={() => onDetails(vehicle.id)}
            >
              <Info size={17} />
            </button>
          </div>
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

// The trip's attendance list: everyone's status, grouped by pickup stop in route order. Each
// stop is collapsed to a count line; the stop the bus is heading to opens by itself. A short
// roster (a parent's own children) is shown as a plain list.
function Roster({
  trip,
  data,
  riders,
  stops,
  nextStopId,
  canDropOff,
  onRider,
  onHome,
}: {
  trip: Trip;
  data: Snapshot;
  riders: Rider[];
  stops: Stop[];
  nextStopId?: string;
  canDropOff: boolean;
  onRider?: (rider: Rider, status: Rider['status']) => Promise<void>;
  onHome?: (rider: Rider) => Promise<void>;
}) {
  const student = (rider: Rider) => data.students.find((item) => item.id === rider.student_id);
  const lastStop = stops[stops.length - 1];
  const count = (list: Rider[], status: Rider['status']) => list.filter((item) => item.status === status).length;
  const summary = (list: Rider[]) =>
    [
      count(list, 'expected') && `${count(list, 'expected')} waiting`,
      count(list, 'boarded') && `${count(list, 'boarded')} on board`,
      count(list, 'dropped_off') && `${count(list, 'dropped_off')} dropped off`,
      count(list, 'absent') && `${count(list, 'absent')} absent`,
    ]
      .filter(Boolean)
      .join(' · ');
  const byRoll = (a: Rider, b: Rider) =>
    (Number.parseInt(student(a)?.roll_number ?? '', 10) || Infinity) -
      (Number.parseInt(student(b)?.roll_number ?? '', 10) || Infinity) ||
    (student(a)?.name ?? '').localeCompare(student(b)?.name ?? '');
  const row = (rider: Rider) => {
    const kid = student(rider);
    const details = [
      data.classes.find((item) => item.id === kid?.class_id)?.name,
      kid?.roll_number ? `Roll ${kid.roll_number}` : '',
      // Everyone usually gets off at school; only say so when it is somewhere else.
      rider.dropoff_stop_id !== lastStop?.id
        ? `Drops at ${stops.find((item) => item.id === rider.dropoff_stop_id)?.name ?? 'assigned stop'}`
        : '',
    ].filter(Boolean);
    return (
      <div className="rider" key={rider.id}>
        <div>
          <strong>{kid?.name ?? 'Assigned student'}</strong>
          {!!details.length && <small>{details.join(' · ')}</small>}
        </div>
        <div>
          <Status status={rider.status} />
          {rider.status === 'absent' && rider.absence_reported_by && <small>Parent: not travelling</small>}
          {rider.home_confirmed_at && <small>Home arrival confirmed</small>}
          {onHome && rider.status === 'dropped_off' && !rider.home_confirmed_at && (
            <div>
              <button className="plain-button" onClick={() => void onHome(rider)}>
                Confirm home arrival
              </button>
            </div>
          )}
          {onRider &&
            (rider.status === 'expected' || (canDropOff && rider.status === 'boarded' && trip.status === 'running')) && (
              <div className="rider-actions">
                {rider.status === 'expected' && (
                  <button className="plain-button" onClick={() => void onRider(rider, 'absent')}>
                    Absent
                  </button>
                )}
                <button
                  className="plain-button"
                  onClick={() => void onRider(rider, rider.status === 'expected' ? 'boarded' : 'dropped_off')}
                >
                  {rider.status === 'expected' ? 'Boarded' : 'Confirm drop-off'}
                </button>
              </div>
            )}
        </div>
      </div>
    );
  };
  const groups = [
    ...stops.map((stop) => ({
      id: stop.id,
      title: `${stop.sequence}. ${stop.name}`,
      list: riders.filter((item) => item.pickup_stop_id === stop.id).sort(byRoll),
    })),
    {
      id: 'other',
      title: 'Other pickups',
      list: riders.filter((item) => !stops.some((stop) => stop.id === item.pickup_stop_id)).sort(byRoll),
    },
  ].filter((group) => group.list.length);

  return (
    <div className="riders">
      <h3>
        <Users size={17} /> Trip roster
        <small>
          {riders.length} student{riders.length === 1 ? '' : 's'} · {summary(riders)}
        </small>
      </h3>
      {riders.length <= 3
        ? riders.map(row)
        : groups.map((group) => (
            <details className="roster-stop" key={group.id} open={group.id === nextStopId}>
              <summary>
                <MapPin size={14} aria-hidden="true" />
                <span>
                  <strong>{group.title}</strong>
                  <small>
                    {group.list.length} pickup{group.list.length === 1 ? '' : 's'} · {summary(group.list)}
                  </small>
                </span>
                {group.id === nextStopId && <em>Next stop</em>}
              </summary>
              {group.list.map(row)}
            </details>
          ))}
    </div>
  );
}
