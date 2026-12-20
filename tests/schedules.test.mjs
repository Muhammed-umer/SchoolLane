import { readdir, readFile } from 'node:fs/promises';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';

test('schedules generate trips, approach alerts fire once, and trackers feed running trips', async () => {
  const db = new PGlite();
  try {
    await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
      create schema auth; grant usage on schema auth to authenticated,anon,service_role;
      create table auth.users(id uuid primary key, email_confirmed_at timestamptz, encrypted_password text);
      create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
      create publication supabase_realtime;`);
    const base = new URL('../supabase/migrations/', import.meta.url);
    for (const file of (await readdir(base)).sort())
      await db.exec(await readFile(new URL(file, base), 'utf8'));
    const id = (i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`;
    const values = (...items) => items.map((item) => `'${id(item)}'`).join(',');
    const as = (user) =>
      db.exec(
        `reset role; set role authenticated; select set_config('request.jwt.claim.sub','${id(user)}',false);`,
      );
    const owner = () => db.exec('reset role;');
    const rows = async (query, params) => (await db.query(query, params)).rows;

    await db.exec(`insert into schools(id,name,time_zone) values ('${id(1)}','Maplewood','UTC');
      insert into auth.users select i::uuid,now(),'hash' from unnest(array[${values(10, 11, 12, 13, 14)}]) s(i);
      insert into profiles(id,school_id,name,email,role,setup_complete) values
      (${values(10, 1)},'Manager','manager@example.com','management',true),(${values(11, 1)},'Teacher','teacher@example.com','teacher',true),
      (${values(12, 1)},'Parent','parent@example.com','parent',true),(${values(13, 1)},'Attendant','attendant@example.com','attendant',true),
      (${values(14, 1)},'Driver','driver@example.com','driver',true);
      insert into classes(id,school_id,teacher_id,name) values (${values(20, 1, 11)},'Class 8A');
      insert into students(id,school_id,class_id,name) values (${values(22, 1, 20)},'First child');
      insert into guardians(school_id,student_id,guardian_id) values (${values(1, 22, 12)});
      insert into vehicles(id,school_id,label,plate,seats) values (${values(30, 1)},'Bus 07','0707',20);
      insert into routes(id,school_id,name) values (${values(40, 1)},'Oak route');
      insert into route_stops(id,school_id,route_id,name,sequence,lat,lng) values
        (${values(41, 1, 40)},'School',1,45.5000,-122.6500),(${values(42, 1, 40)},'Oak',2,45.5200,-122.6300);`);

    // Management creates a schedule for every weekday so the test is independent of today's date.
    await as(10);
    const schedule = (
      await rows(
        `insert into trip_schedules(school_id,route_id,vehicle_id,driver_id,attendant_id,label,departure_time,weekdays,starts_on)
         values ($1,$2,$3,$4,$5,'Afternoon','23:59',array[1,2,3,4,5,6,7]::smallint[],current_date) returning id`,
        [id(1), id(40), id(30), id(14), id(13)],
      )
    )[0].id;
    await db.query(
      `insert into schedule_riders(school_id,schedule_id,student_id,pickup_stop_id,dropoff_stop_id) values ($1,$2,$3,$4,$5)`,
      [id(1), schedule, id(22), id(41), id(42)],
    );
    await assert.rejects(
      db.query(
        `insert into schedule_riders(school_id,schedule_id,student_id,pickup_stop_id,dropoff_stop_id) values ($1,$2,$3,$4,$5)`,
        [id(1), schedule, id(22), id(42), id(41)],
      ),
    );
    const first = (await rows('select generate_my_trips(6) as result'))[0].result;
    assert.equal(first.trips, 7);
    assert.equal(first.riders, 7);
    const again = (await rows('select generate_my_trips(6) as result'))[0].result;
    assert.equal(again.trips, 0);
    assert.equal(again.riders, 0);

    // A closure cancels that day's generated trip and blocks regeneration.
    const cancelled = (await rows(`select add_school_closure(current_date + 1, 'Holiday') as n`))[0].n;
    assert.equal(cancelled, 1);
    assert.equal((await rows('select generate_my_trips(6) as result'))[0].result.trips, 0);
    const snapshot = (await rows('select dashboard_snapshot() as data'))[0].data;
    assert.equal(snapshot.schedules.length, 1);
    assert.equal(snapshot.closures.length, 1);

    // Non-management users cannot see or generate schedules.
    await as(11);
    assert.equal((await rows('select * from trip_schedules')).length, 0);
    await assert.rejects(db.query('select generate_my_trips(6)'));

    // Start today's trip and register a tracker for the bus.
    await owner();
    const today = (await rows(`select id from trips where schedule_id = $1 and service_date = current_date`, [schedule]))[0].id;
    await db.query(`update riders set status = 'boarded' where trip_id = $1`, [today]);
    await db.query(`update trips set status = 'running' where id = $1`, [today]);
    await db.query(`update trips set next_stop_id = $1 where id = $2`, [id(42), today]);
    const hash = 'a'.repeat(64);
    await db.query(`insert into vehicle_trackers(vehicle_id,school_id,token_hash) values ($1,$2,$3)`, [id(30), id(1), hash]);
    assert.deepEqual((await rows(`select save_tracker_gps($1,45.5,-122.65,now()) as r`, ['b'.repeat(64)]))[0].r, { known: false });

    // Far from the next stop: accepted, no alert.
    let saved = (await rows(`select save_tracker_gps($1,45.5,-122.65,now() - interval '20 seconds') as r`, [hash]))[0].r;
    assert.equal(saved.accepted, true);
    assert.equal(saved.trip, today);
    const approach = `select * from notifications where event_key like 'approach:%'`;
    assert.equal((await rows(approach)).length, 0);

    // Inside the approach radius of Oak: one alert for the boarded rider's guardian, deduplicated.
    saved = (await rows(`select save_tracker_gps($1,45.518,-122.632,now() - interval '10 seconds') as r`, [hash]))[0].r;
    assert.equal(saved.accepted, true);
    await rows(`select save_tracker_gps($1,45.5199,-122.6301,now()) as r`, [hash]);
    const alerts = await rows(approach);
    assert.equal(alerts.length, 1);
    assert.equal(alerts[0].user_id, id(12));

    // Provider ETAs only apply to the trip's current next stop.
    assert.equal((await rows('select record_eta($1,$2,7) as ok', [today, id(41)]))[0].ok, false);
    assert.equal((await rows('select record_eta($1,$2,7) as ok', [today, id(42)]))[0].ok, true);
    assert.ok((await rows('select eta_updated_at from trips where id = $1', [today]))[0].eta_updated_at);

    // Saved road geometry survives a rename but is cleared when a stop moves.
    await db.query(`select save_route_path($1,'[[45.5,-122.65],[45.51,-122.64],[45.52,-122.63]]'::jsonb)`, [id(40)]);
    assert.ok((await rows('select path from routes where id = $1', [id(40)]))[0].path);
    await db.query(`update route_stops set name = 'Oak Street' where id = $1`, [id(42)]);
    assert.ok((await rows('select path from routes where id = $1', [id(40)]))[0].path);
    await db.query(`update route_stops set lat = lat + 0.001 where id = $1`, [id(42)]);
    assert.equal((await rows('select path from routes where id = $1', [id(40)]))[0].path, null);

    // Tracker hashes stay hidden from signed-in users; management sees status only.
    await as(10);
    await assert.rejects(db.query('select * from vehicle_trackers'));
    const trackers = (await rows('select dashboard_snapshot() as data'))[0].data.trackers;
    assert.equal(trackers.length, 1);
    assert.equal(trackers[0].token_hash, undefined);
  } finally {
    await db.close();
  }
});
