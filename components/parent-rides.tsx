'use client';

import { useState } from 'react';
import { CalendarX2, Undo2 } from 'lucide-react';
import { stopEta } from '../lib/eta';
import { stopPassed, type Rider, type Snapshot } from '../lib/model';
import { Status } from './trips';

function addDays(date: string, days: number) {
  const value = new Date(`${date}T12:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

// Lets a parent tell the bus team, ahead of time, that a child is not travelling.
export default function ParentRides({
  data,
  today,
  onAbsence,
}: {
  data: Snapshot;
  today: string;
  onAbsence: (rider: Rider, notTravelling: boolean) => Promise<void>;
}) {
  const [busy, setBusy] = useState('');
  if (!today) return null;
  const tomorrow = addDays(today, 1);
  const days = [
    { date: today, name: 'Today' },
    { date: tomorrow, name: 'Tomorrow' },
  ];
  const rides = data.riders
    .map((rider) => {
      const trip = data.trips.find((item) => item.id === rider.trip_id);
      const route = data.routes.find((item) => item.id === trip?.route_id);
      return { rider, trip, route };
    })
    .filter(
      (item): item is typeof item & { trip: NonNullable<typeof item.trip> } =>
        !!item.trip && (item.trip.service_date === today || item.trip.service_date === tomorrow),
    )
    .sort((a, b) =>
      (a.trip.service_date + a.trip.departure_time).localeCompare(b.trip.service_date + b.trip.departure_time),
    );

  async function change(rider: Rider, notTravelling: boolean) {
    setBusy(rider.id);
    await onAbsence(rider, notTravelling);
    setBusy('');
  }

  return (
    <section className="panel parent-rides">
      <div className="panel-heading">
        <div>
          <h2>Travel plans</h2>
          <p>Not riding the bus? Let the bus team know before pickup.</p>
        </div>
      </div>
      {!rides.length && <p className="empty-note">No rides planned for today or tomorrow.</p>}
      {days.map((day) => {
        const list = rides.filter((item) => item.trip.service_date === day.date);
        if (!list.length) return null;
        return (
          <div className="parent-ride-day" key={day.date}>
            <h3>{day.name}</h3>
            {list.map(({ rider, trip, route }) => {
              const child = data.students.find((item) => item.id === rider.student_id)?.name ?? 'Your child';
              const pickup = route?.stops.find((item) => item.id === rider.pickup_stop_id)?.name;
              const open = !stopPassed(trip, rider.pickup_stop_id, route);
              const planned = stopEta(trip, route, rider.pickup_stop_id)?.planned;
              const byParent = rider.status === 'absent' && !!rider.absence_reported_by;
              return (
                <div className={`parent-ride ${rider.status === 'absent' ? 'off' : ''}`} key={rider.id}>
                  <div>
                    <strong>{child}</strong>
                    <small>
                      {trip.label}
                      {pickup ? ` · pickup at ${pickup}` : ''}
                      {planned ? ` around ${planned}` : ` · bus leaves ${trip.departure_time.slice(0, 5)}`}
                    </small>
                  </div>
                  <div className="parent-ride-actions">
                    {rider.status === 'absent' ? (
                      <span className="status gray">
                        <i />
                        {byParent ? 'Not travelling' : 'Marked absent'}
                      </span>
                    ) : (
                      <Status status={rider.status} />
                    )}
                    {open && rider.status === 'expected' && (
                      <button
                        className="plain-button"
                        disabled={busy === rider.id}
                        onClick={() => void change(rider, true)}
                      >
                        <CalendarX2 size={15} /> Not travelling
                      </button>
                    )}
                    {open && byParent && (
                      <button
                        className="plain-button"
                        disabled={busy === rider.id}
                        onClick={() => void change(rider, false)}
                      >
                        <Undo2 size={15} /> Travelling after all
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        );
      })}
    </section>
  );
}
