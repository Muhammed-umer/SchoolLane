'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { BusFront, CirclePlay, Square } from 'lucide-react';
import { supabase } from '../lib/supabase';
import type { Person, Snapshot, Trip, Vehicle } from '../lib/model';
import { buildTrack, pointAt } from '../lib/simulation';

// Demo simulator for management. It drives each bus along its road path and uses the same
// database actions as a real trip: start the trip, send GPS, check every stop (everyone boards
// at their pickup and is dropped at their drop-off), then complete the trip. Parents, crew and
// teachers watch it live on their own devices. The simulation runs in this browser tab.

const busKmh = 28;
const tickMs = 2000;
const dwellMs = 4000;
export const speeds = [1, 5, 10, 20];

type Lane = { state: 'running' | 'done' | 'error'; text: string };

export function useSimulator(data: Snapshot, profile: Person | null, today: string, reload: () => Promise<void>) {
  const manager = profile?.role === 'management';
  const [demoBuses, setDemoBuses] = useState<string[]>([]);
  const [lanes, setLanes] = useState<Record<string, Lane>>({});
  const [speed, setSpeed] = useState(10);
  const latest = useRef({ data, profile, today, speed, reload });
  latest.current = { data, profile, today, speed, reload };
  const controllers = useRef(new Map<string, AbortController>());
  const scheduleCount = data.schedules.length;

  // Ask the server which buses are demo buses (crewed by demo accounts); only those can run.
  useEffect(() => {
    if (!manager || !supabase) return;
    const client = supabase;
    let active = true;
    void (async () => {
      try {
        const { data: session } = await client.auth.getSession();
        const response = await fetch('/api/demo/gps', {
          headers: { Authorization: `Bearer ${session.session?.access_token ?? ''}` },
        });
        const body = await response.json();
        if (active && Array.isArray(body.vehicleIds)) setDemoBuses(body.vehicleIds);
      } catch {
        // No demo buses shown; the rest of Live fleet is unaffected.
      }
    })();
    return () => {
      active = false;
    };
  }, [manager, scheduleCount]);

  useEffect(() => {
    const running = controllers.current;
    return () => running.forEach((controller) => controller.abort());
  }, []);

  const lane = useCallback((vehicleId: string, next: Lane) => {
    setLanes((current) => ({ ...current, [vehicleId]: next }));
  }, []);

  const drive = useCallback(
    async (vehicle: Vehicle, signal: AbortSignal) => {
      const client = supabase!;
      const trip = await prepareTrip(vehicle);
      const route = latest.current.data.routes.find((item) => item.id === trip.route_id);
      if (!route || route.stops.length < 2) throw new Error('The route needs at least two stops.');
      const track = buildTrack(route);
      const stops = route.stops;
      let next = stops.findIndex((stop) => stop.id === trip.next_stop_id);
      if (next < 0) next = stops.length;
      let distance = next > 0 ? track.stopAt[next - 1] : 0;
      const onBoard = () =>
        latest.current.data.riders.filter((rider) => rider.trip_id === trip.id && rider.status === 'boarded').length;

      while (next < stops.length) {
        const stop = stops[next];
        while (distance < track.stopAt[next] - 1) {
          await wait(tickMs, signal);
          const metresPerSecond = (busKmh * 1000 * latest.current.speed) / 3600;
          distance = Math.min(track.stopAt[next], distance + (metresPerSecond * tickMs) / 1000);
          const [lat, lng] = pointAt(track, distance);
          const eta = Math.round((track.stopAt[next] - distance) / metresPerSecond / 60);
          await sendPosition(trip.id, lat, lng, eta, stop.id);
          lane(vehicle.id, {
            state: 'running',
            text: `Heading to ${stop.name} · ${eta < 1 ? 'under a minute' : `${eta} min`} · ${onBoard()} on board`,
          });
        }
        await sendPosition(trip.id, stop.lat, stop.lng, 0, stop.id);
        lane(vehicle.id, { state: 'running', text: `At ${stop.name} · checking students` });
        await wait(dwellMs, signal);
        const result = await client.rpc('record_stop', { target_trip: trip.id, target_stop: stop.id, held: [] });
        if (result.error) throw new Error(result.error.message);
        await latest.current.reload();
        const done = result.data as { boarded: number; dropped: number; on_board: number };
        lane(vehicle.id, {
          state: 'running',
          text: `${stop.name}: ${done.boarded ? `${done.boarded} boarded` : `${done.dropped} dropped off`} · ${done.on_board} on board`,
        });
        next++;
        distance = track.stopAt[next - 1];
      }
      await wait(dwellMs / 2, signal);
      const finished = await client.rpc('change_trip_status', { target_trip: trip.id, next_status: 'completed' });
      if (finished.error) throw new Error(finished.error.message);
      await latest.current.reload();
      lane(vehicle.id, { state: 'done', text: `Trip complete at ${stops[stops.length - 1].name}` });
    },
    [lane],
  );

  const start = useCallback(
    (vehicles: Vehicle[]) => {
      if (!supabase) return;
      for (const vehicle of vehicles) {
        if (controllers.current.has(vehicle.id)) continue;
        const controller = new AbortController();
        controllers.current.set(vehicle.id, controller);
        lane(vehicle.id, { state: 'running', text: 'Starting the trip…' });
        drive(vehicle, controller.signal)
          .catch((failure) => {
            if (controller.signal.aborted) lane(vehicle.id, { state: 'done', text: 'Paused. Start again to continue from the next stop.' });
            else lane(vehicle.id, { state: 'error', text: failure instanceof Error ? failure.message : 'The simulation stopped.' });
          })
          .finally(() => controllers.current.delete(vehicle.id));
      }
    },
    [drive, lane],
  );

  const stop = useCallback((vehicles: Vehicle[]) => {
    for (const vehicle of vehicles) controllers.current.get(vehicle.id)?.abort();
  }, []);

  // Buses with a weekly schedule and students; the simulator copies that roster into its trip.
  const vehicles = data.vehicles.filter((vehicle) =>
    demoBuses.includes(vehicle.id) &&
    data.schedules.some(
      (plan) => plan.active && plan.vehicle_id === vehicle.id && data.schedule_riders.some((r) => r.schedule_id === plan.id),
    ),
  );
  const isRunning = (vehicle: Vehicle) => lanes[vehicle.id]?.state === 'running';

  const [open, setOpen] = useState(false);
  const available = manager && vehicles.length > 0;
  return { available, open, setOpen, vehicles, lanes, speed, setSpeed, start, stop, isRunning };

  // Uses the running trip, else today's scheduled trip, else creates a trip for now from the
  // bus's weekly schedule, then starts it.
  async function prepareTrip(vehicle: Vehicle): Promise<Trip> {
    const client = supabase!;
    const { data: snapshot, profile: me, today: day } = latest.current;
    let trip =
      snapshot.trips.find((item) => item.vehicle_id === vehicle.id && item.status === 'running') ??
      snapshot.trips.find(
        (item) =>
          item.vehicle_id === vehicle.id &&
          item.status === 'scheduled' &&
          item.service_date === day &&
          snapshot.riders.some((rider) => rider.trip_id === item.id),
      );
    if (!trip) {
      const plan = snapshot.schedules.find((item) => item.active && item.vehicle_id === vehicle.id);
      if (!plan || !me) throw new Error(`${vehicle.label} has no weekly schedule.`);
      const time = new Date().toTimeString().slice(0, 8);
      const created = await client
        .from('trips')
        .insert({
          school_id: me.school_id,
          route_id: plan.route_id,
          vehicle_id: vehicle.id,
          driver_id: plan.driver_id,
          attendant_id: plan.attendant_id,
          label: `${plan.label} · ${time.slice(0, 5)}`,
          service_date: day,
          departure_time: time,
        });
      if (created.error) throw new Error(created.error.message);
      // The new row cannot be returned by the insert itself (its read rule checks the stored
      // trip), so look it up by bus, date and its exact start time.
      const found = await client
        .from('trips')
        .select('*')
        .eq('vehicle_id', vehicle.id)
        .eq('service_date', day)
        .eq('departure_time', time)
        .order('id')
        .limit(1)
        .single();
      if (found.error) throw new Error(found.error.message);
      trip = found.data as Trip;
      const roster = snapshot.schedule_riders
        .filter((item) => item.schedule_id === plan.id)
        .map((item) => ({
          school_id: me.school_id,
          trip_id: trip!.id,
          student_id: item.student_id,
          pickup_stop_id: item.pickup_stop_id,
          dropoff_stop_id: item.dropoff_stop_id,
        }));
      const seated = await client.from('riders').insert(roster);
      if (seated.error) throw new Error(seated.error.message);
    }
    if (trip.status === 'scheduled') {
      const started = await client.rpc('change_trip_status', { target_trip: trip.id, next_status: 'running' });
      if (started.error) throw new Error(started.error.message);
      trip = { ...trip, status: 'running' };
    }
    await latest.current.reload();
    return latest.current.data.trips.find((item) => item.id === trip!.id) ?? trip;
  }
}

export type Simulator = ReturnType<typeof useSimulator>;

// The button on Live fleet that opens (or closes) the simulator panel.
export function SimulatorButton({ sim }: { sim: Simulator }) {
  if (!sim.available) return null;
  const anyRunning = sim.vehicles.some(sim.isRunning);
  return (
    <button
      type="button"
      className={`secondary-button simulator-toggle ${anyRunning ? 'running' : ''}`}
      onClick={() => sim.setOpen(!sim.open)}
      aria-expanded={sim.open}
    >
      <CirclePlay size={15} /> {anyRunning ? 'Demo running' : 'Demo simulator'}
    </button>
  );
}

export function SimulatorPanel({ sim }: { sim: Simulator }) {
  if (!sim.available || !sim.open) return null;
  const anyRunning = sim.vehicles.some(sim.isRunning);
  return (
    <section className="panel simulator-panel">
      <div className="panel-heading">
        <div>
          <h2>Demo simulator</h2>
          <p>Drives the demo buses along their routes and checks every stop. Keep this tab open while it runs.</p>
        </div>
        <label className="simulator-speed">
          Speed
          <select value={sim.speed} onChange={(event) => sim.setSpeed(Number(event.target.value))}>
            {speeds.map((value) => (
              <option key={value} value={value}>
                {value === 1 ? 'Real time' : `${value}× faster`}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="simulator-actions">
        <button className="primary-button" onClick={() => sim.start(sim.vehicles)} disabled={sim.vehicles.every(sim.isRunning)}>
          <CirclePlay size={16} /> Simulate all buses
        </button>
        {anyRunning && (
          <button className="secondary-button" onClick={() => sim.stop(sim.vehicles)}>
            <Square size={15} /> Stop all
          </button>
        )}
      </div>
      <ul className="simulator-list">
        {sim.vehicles.map((vehicle) => {
          const lane = sim.lanes[vehicle.id];
          const running = sim.isRunning(vehicle);
          return (
            <li key={vehicle.id} className={`simulator-lane ${lane?.state ?? ''}`}>
              <span className="square-icon blue">
                <BusFront size={17} />
              </span>
              <span className="simulator-lane-text">
                <strong>{vehicle.label}</strong>
                <small role="status">{lane?.text ?? 'Ready'}</small>
              </span>
              <button
                className="secondary-button"
                onClick={() => (running ? sim.stop([vehicle]) : sim.start([vehicle]))}
                aria-label={`${running ? 'Stop' : 'Simulate'} ${vehicle.label}`}
              >
                {running ? <Square size={14} /> : <CirclePlay size={15} />}
                {running ? 'Stop' : 'Simulate'}
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

async function sendPosition(tripId: string, lat: number, lng: number, etaMinutes: number, nextStopId: string) {
  const { data: session } = await supabase!.auth.getSession();
  const response = await fetch('/api/demo/gps', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.session?.access_token ?? ''}` },
    body: JSON.stringify({ tripId, lat, lng, etaMinutes: Math.min(240, Math.max(0, etaMinutes)), nextStopId }),
  });
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw new Error(body.error ?? 'The bus position could not be sent.');
  }
}

function wait(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    if (signal.aborted) return reject(new Error('aborted'));
    const timer = window.setTimeout(resolve, ms);
    signal.addEventListener(
      'abort',
      () => {
        window.clearTimeout(timer);
        reject(new Error('aborted'));
      },
      { once: true },
    );
  });
}
