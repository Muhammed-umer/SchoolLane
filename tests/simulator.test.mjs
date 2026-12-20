import { readdir, readFile } from 'node:fs/promises';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import { buildTrack, metres, pointAt } from '../lib/simulation.ts';

test('the simulator path places stops in order and moves along the road', () => {
  const route = {
    path: [[11.30, 77.70], [11.31, 77.70], [11.31, 77.71], [11.32, 77.71]],
    stops: [
      { lat: 11.30, lng: 77.70 },
      { lat: 11.3101, lng: 77.7049 },
      { lat: 11.32, lng: 77.71 },
    ],
  };
  const track = buildTrack(route);
  assert.equal(track.stopAt[0], 0);
  assert.ok(track.stopAt[1] > 0 && track.stopAt[1] < track.stopAt[2]);
  assert.equal(Math.round(track.stopAt[2]), Math.round(track.along[track.along.length - 1]));
  // Halfway along the first segment is halfway between its two points.
  const [lat, lng] = pointAt(track, track.along[1] / 2);
  assert.ok(Math.abs(lat - 11.305) < 1e-6 && Math.abs(lng - 77.7) < 1e-6);
  assert.deepEqual(pointAt(track, 1e9), [11.32, 77.71]);
  assert.ok(Math.abs(metres([11.30, 77.70], [11.31, 77.70]) - 1112) < 5);
  // Without a road path the stops themselves are the path.
  assert.equal(buildTrack({ path: null, stops: route.stops }).points.length, 3);
});

test('management can run a simulated trip from a weekly schedule', async () => {
  const db = new PGlite();
  try {
    await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
      create schema auth; grant usage on schema auth to authenticated,anon,service_role;
      create table auth.users(id uuid primary key, email_confirmed_at timestamptz, encrypted_password text);
      create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
      create publication supabase_realtime;`);
    const base = new URL('../supabase/migrations/', import.meta.url);
    for (const file of (await readdir(base)).sort()) await db.exec(await readFile(new URL(file, base), 'utf8'));
    const id = (i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`;
    const values = (...items) => items.map((item) => `'${id(item)}'`).join(',');
    const as = (user) =>
      db.exec(`reset role; set role authenticated; select set_config('request.jwt.claim.sub','${id(user)}',false);`);
    const rows = async (query, params) => (await db.query(query, params)).rows;

    await db.exec(`insert into schools(id,name,time_zone) values ('${id(1)}','Maplewood','UTC');
      insert into auth.users select i::uuid,now(),'hash' from unnest(array[${values(10, 12, 13, 14)}]) s(i);
      insert into profiles(id,school_id,name,email,role,setup_complete) values
      (${values(10, 1)},'Manager','manager@example.com','management',true),(${values(12, 1)},'Parent','parent@example.com','parent',true),
      (${values(13, 1)},'Bus A Attender','attender@example.com','attendant',true),(${values(14, 1)},'Bus A Driver','driver@example.com','driver',true);
      insert into classes(id,school_id,name) values (${values(20, 1)},'5th A');
      insert into students(id,school_id,class_id,name) values (${values(22, 1, 20)},'Aarav'),(${values(23, 1, 20)},'Diya');
      insert into guardians(school_id,student_id,guardian_id) values (${values(1, 22, 12)});
      insert into vehicles(id,school_id,label,plate,seats) values (${values(30, 1)},'Bus A','TN 33 SL 1001',40);
      insert into routes(id,school_id,name) values (${values(40, 1)},'Route A');
      insert into route_stops(id,school_id,route_id,name,sequence,lat,lng) values
        (${values(41, 1, 40)},'Chithode',1,11.395,77.658),(${values(42, 1, 40)},'Villarasampatti',2,11.347,77.671),
        (${values(43, 1, 40)},'School',3,11.332,77.706);
      insert into trip_schedules(id,school_id,route_id,vehicle_id,driver_id,attendant_id,label,departure_time,weekdays,starts_on)
        values (${values(60, 1, 40, 30, 14, 13)},'Bus A morning run','07:30','{1,2,3,4,5,6,7}',current_date);
      insert into schedule_riders(school_id,schedule_id,student_id,pickup_stop_id,dropoff_stop_id) values
        (${values(1, 60, 22, 41, 43)}),(${values(1, 60, 23, 42, 43)});`);

    // What the simulator sends as management: a trip for now, its roster, then start it.
    // The insert cannot return the row, so the simulator reads it back by bus, date and time.
    await as(10);
    await db.query(
      `insert into trips(school_id,route_id,vehicle_id,driver_id,attendant_id,label,service_date,departure_time)
       values ($1,$2,$3,$4,$5,'Bus A morning run · 12:00',current_date,'12:00:05')`,
      [id(1), id(40), id(30), id(14), id(13)],
    );
    const trip = (
      await rows(
        `select id,next_stop_id from trips where vehicle_id = $1 and service_date = current_date and departure_time = '12:00:05'`,
        [id(30)],
      )
    )[0];
    assert.equal(trip.next_stop_id, id(41));
    await db.query(
      `insert into riders(school_id,trip_id,student_id,pickup_stop_id,dropoff_stop_id)
       select school_id,$1,student_id,pickup_stop_id,dropoff_stop_id from schedule_riders where schedule_id = $2`,
      [trip.id, id(60)],
    );
    await db.query(`select change_trip_status($1,'running')`, [trip.id]);
    for (const stop of [41, 42, 43]) await db.query('select record_stop($1,$2,$3)', [trip.id, id(stop), []]);
    await db.query(`select change_trip_status($1,'completed')`, [trip.id]);

    await db.exec('reset role;');
    assert.deepEqual(
      (await rows('select status from riders where trip_id = $1', [trip.id])).map((r) => r.status),
      ['dropped_off', 'dropped_off'],
    );
    assert.deepEqual(
      (await rows(`select title from notifications where user_id = $1 order by title`, [id(12)])).map((r) => r.title),
      ['Boarding recorded', 'Drop-off confirmed'],
    );
    // A second run the same day gets its own trip and roster.
    await as(10);
    await db.query(
      `insert into trips(school_id,route_id,vehicle_id,driver_id,attendant_id,label,service_date,departure_time)
       values ($1,$2,$3,$4,$5,'Bus A morning run · 12:30',current_date,'12:30:00')`,
      [id(1), id(40), id(30), id(14), id(13)],
    );
  } finally {
    await db.close();
  }
});
