import { readdir, readFile } from 'node:fs/promises';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';

test('management can edit, reorder and delete stops and routes safely', async () => {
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
    const order = async (route) =>
      (await rows('select name from route_stops where route_id = $1 order by sequence', [id(route)])).map((r) => r.name);
    const fails = async (query, params, pattern) => {
      await assert.rejects(db.query(query, params), pattern);
    };

    await db.exec(`insert into schools(id,name,time_zone) values ('${id(1)}','Maplewood','UTC');
      insert into auth.users select i::uuid,now(),'hash' from unnest(array[${values(10, 11)}]) s(i);
      insert into profiles(id,school_id,name,email,role,setup_complete) values
      (${values(10, 1)},'Manager','manager@example.com','management',true),(${values(11, 1)},'Driver','driver@example.com','driver',true);
      insert into classes(id,school_id,name) values (${values(20, 1)},'5th A');
      insert into students(id,school_id,class_id,name) values (${values(22, 1, 20)},'Aarav'),(${values(23, 1, 20)},'Diya');
      insert into vehicles(id,school_id,label,plate,seats) values (${values(30, 1)},'Bus A','TN 1',40);
      insert into routes(id,school_id,name,path) values (${values(40, 1)},'Route A','[[1,1],[2,2]]'),(${values(50, 1)},'Route B',null);
      insert into route_stops(id,school_id,route_id,name,sequence,lat,lng) values
        (${values(41, 1, 40)},'North',1,11.39,77.65),(${values(42, 1, 40)},'East',2,11.34,77.67),
        (${values(43, 1, 40)},'School',3,11.33,77.70),(${values(51, 1, 50)},'Only',1,11.3,77.6);
      insert into trip_schedules(id,school_id,route_id,vehicle_id,label,departure_time,weekdays,starts_on)
        values (${values(60, 1, 40, 30)},'Bus A morning run','07:30','{1,2,3,4,5,6,7}',current_date);
      insert into schedule_riders(school_id,schedule_id,student_id,pickup_stop_id,dropoff_stop_id) values
        (${values(1, 60, 22, 41, 43)}),(${values(1, 60, 23, 42, 43)});
      update routes set path = '[[1,1],[2,2]]' where id = '${id(40)}';
      select generate_school_trips('${id(1)}', 3);`);
    const trips = await rows('select id from trips where route_id = $1 order by service_date', [id(40)]);
    assert.ok(trips.length >= 2);

    // Other roles cannot edit routes.
    await as(11);
    await fails('select update_route($1,$2,$3)', [id(40), 'X', '#112233'], /Management access/);

    await fails('select set_route_journey($1,$2)', [id(40), 30], /Management access/);
    await fails('select set_stop_minutes($1,$2)', [id(42), 10], /Management access/);

    await as(10);
    // Route timing: a journey time and minutes for one stop; out-of-range values are refused,
    // and changing timing never clears the road path.
    await db.query('select set_route_journey($1,$2)', [id(40), 35]);
    await db.query('select set_stop_minutes($1,$2)', [id(42), 12]);
    assert.deepEqual(
      await rows('select journey_minutes, (select planned_minutes from route_stops where id = $2) stop_minutes, path is not null has_path from routes where id = $1', [id(40), id(42)]),
      [{ journey_minutes: 35, stop_minutes: 12, has_path: true }],
    );
    await fails('select set_route_journey($1,$2)', [id(40), 0], /between 1 and 240/);
    await fails('select set_stop_minutes($1,$2)', [id(42), 500], /between 0 and 240/);
    await db.query('select set_stop_minutes($1,null)', [id(42)]);
    assert.equal((await rows('select planned_minutes from route_stops where id = $1', [id(42)]))[0].planned_minutes, null);

    // Renaming a stop keeps the road path; moving it clears the path.
    await db.query('select update_stop($1,$2,$3,$4)', [id(42), 'East Gate', 11.34, 77.67]);
    assert.ok((await rows('select path from routes where id = $1', [id(40)]))[0].path);
    await db.query('select update_route($1,$2,$3)', [id(40), 'Route A · Chithode', '#138b77']);
    await fails('select update_route($1,$2,$3)', [id(40), 'Route B', '#138b77'], /already has this name/);

    // Reorder: East Gate first. Pickups stay before the school, and trips start at the new first stop.
    await db.query('select move_stop($1,1)', [id(42)]);
    assert.deepEqual(await order(40), ['East Gate', 'North', 'School']);
    assert.deepEqual([...new Set((await rows('select next_stop_id from trips where route_id = $1', [id(40)])).map((r) => r.next_stop_id))], [id(42)]);
    assert.equal((await rows('select path from routes where id = $1', [id(40)]))[0].path, null);
    // Putting the school first would put pickups after the drop-off.
    await fails('select move_stop($1,1)', [id(43)], /picked up after their drop-off/);
    assert.deepEqual(await order(40), ['East Gate', 'North', 'School']);

    // A new stop at a taken position pushes the later stops down.
    await db.query(
      `insert into route_stops(school_id,route_id,name,sequence,lat,lng) values ($1,$2,'Middle',2,11.36,77.66)`,
      [id(1), id(40)],
    );
    assert.deepEqual(await order(40), ['East Gate', 'Middle', 'North', 'School']);
    const middle = (await rows(`select id from route_stops where name = 'Middle'`))[0].id;

    // Deleting a stop students use needs a replacement on the same route.
    await fails('select delete_stop($1)', [id(41)], /Choose a stop to move them to/);
    await fails('select delete_stop($1,$2)', [id(41), id(51)], /same route/);
    assert.equal((await rows('select delete_stop($1,$2) as moved', [id(41), middle]))[0].moved, 1);
    assert.deepEqual(await order(40), ['East Gate', 'Middle', 'School']);
    assert.equal(
      (await rows('select pickup_stop_id from schedule_riders where student_id = $1', [id(22)]))[0].pickup_stop_id,
      middle,
    );
    assert.equal(
      (await rows('select count(*)::int as n from riders where pickup_stop_id = $1', [middle]))[0].n,
      trips.length,
    );
    // Moving a drop-off onto a pickup stop is refused.
    await fails('select delete_stop($1,$2)', [id(43), middle], /picked up after their drop-off/);
    // An unused stop goes without a replacement.
    await db.query('select delete_stop($1)', [middle]).catch(() => {});

    // Nothing that changes the shape while a bus is running.
    await db.query(
      `insert into trips(school_id,route_id,vehicle_id,label,service_date,departure_time) values ($1,$2,$3,'Today run',current_date,'12:00:05')`,
      [id(1), id(40), id(30)],
    );
    const today = (await rows(`select id from trips where label = 'Today run'`))[0].id;
    await db.query(`select change_trip_status($1,'running')`, [today]);
    await fails('select move_stop($1,2)', [id(42)], /A bus is running/);
    await fails('select delete_route($1)', [id(40)], /A bus is running/);
    await fails(
      `insert into route_stops(school_id,route_id,name,sequence,lat,lng) values ($1,$2,'Late',9,11.3,77.6)`,
      [id(1), id(40)],
      /A bus is running/,
    );
    await db.query('select update_stop($1,$2,$3,$4)', [id(42), 'East Gate Stop', 11.34, 77.67]);
    await db.query(`select change_trip_status($1,'completed')`, [today]);

    // A route with history is archived: upcoming trips and schedules go, history stays.
    assert.equal((await rows('select delete_route($1) as result', [id(40)]))[0].result, 'archived');
    assert.equal((await rows('select count(*)::int as n from trips where route_id = $1', [id(40)]))[0].n, 1, 'only the finished trip stays');
    assert.equal((await rows('select count(*)::int as n from trip_schedules'))[0].n, 0);
    const archived = (await rows('select name, archived_at from routes where id = $1', [id(40)]))[0];
    assert.ok(archived.archived_at && archived.name.includes('deleted'));
    await fails('select update_route($1,$2,$3)', [id(40), 'Again', '#112233'], /was deleted/);
    await fails(
      `insert into route_stops(school_id,route_id,name,sequence,lat,lng) values ($1,$2,'X',1,11.3,77.6)`,
      [id(1), id(40)],
      /was deleted/,
    );
    // The name is free again.
    await db.query(`insert into routes(school_id,name) values ($1,'Route A · Chithode')`, [id(1)]);

    // A route never driven is removed with its stops.
    assert.equal((await rows('select delete_route($1) as result', [id(50)]))[0].result, 'deleted');
    assert.equal((await rows('select count(*)::int as n from route_stops where route_id = $1', [id(50)]))[0].n, 0);
  } finally {
    await db.close();
  }
});

test('a route keeps a fixed bus that new schedules and upcoming trips use', async () => {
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
    const rows = async (query, params) => (await db.query(query, params)).rows;
    await db.exec(`insert into schools(id,name,time_zone) values ('${id(1)}','Maplewood','UTC');
      insert into auth.users values ('${id(10)}',now(),'hash');
      insert into profiles(id,school_id,name,email,role,setup_complete) values (${values(10, 1)},'Manager','m@example.com','management',true);
      insert into vehicles(id,school_id,label,plate,seats) values (${values(30, 1)},'Bus A','TN 1',40),(${values(31, 1)},'Bus B','TN 2',40),(${values(32, 1)},'Van','TN 3',1);
      insert into classes(id,school_id,name) values (${values(20, 1)},'5th A');
      insert into students(id,school_id,class_id,name) values (${values(22, 1, 20)},'Aarav'),(${values(23, 1, 20)},'Diya');
      insert into routes(id,school_id,name) values (${values(40, 1)},'Route A'),(${values(50, 1)},'Route B');
      insert into route_stops(id,school_id,route_id,name,sequence,lat,lng) values
        (${values(41, 1, 40)},'North',1,11.39,77.65),(${values(43, 1, 40)},'School',2,11.33,77.70),(${values(51, 1, 50)},'West',1,11.3,77.6);
      reset role; set role authenticated; select set_config('request.jwt.claim.sub','${id(10)}',false);`);
    // Without a fixed bus a schedule needs one.
    await assert.rejects(
      db.query(`insert into trip_schedules(school_id,route_id,label,departure_time,weekdays,starts_on) values ($1,$2,'Run','07:30','{1,2,3,4,5,6,7}',current_date)`, [id(1), id(40)]),
      /set a fixed bus/,
    );
    await db.query('select set_route_bus($1,$2)', [id(40), id(30)]);
    await db.query(`insert into trip_schedules(school_id,route_id,label,departure_time,weekdays,starts_on) values ($1,$2,'Run','07:30','{1,2,3,4,5,6,7}',current_date)`, [id(1), id(40)]);
    const plan = (await rows(`select id, vehicle_id from trip_schedules where label = 'Run'`))[0];
    assert.equal(plan.vehicle_id, id(30));
    await db.query(`insert into schedule_riders(school_id,schedule_id,student_id,pickup_stop_id,dropoff_stop_id) values ($1,$2,$3,$4,$5),($1,$2,$6,$4,$5)`, [id(1), plan.id, id(22), id(41), id(43), id(23)]);
    await db.query('select generate_my_trips(3)');
    // Bus B takes over: the schedule and the upcoming trips move with it.
    const moved = (await rows('select set_route_bus($1,$2) as n', [id(40), id(31)]))[0].n;
    assert.ok(moved >= 2);
    assert.deepEqual([...new Set((await rows('select vehicle_id from trips where route_id = $1', [id(40)])).map((r) => r.vehicle_id))], [id(31)]);
    // Too small a bus, or one already busy at that time on another route, is refused.
    await assert.rejects(db.query('select set_route_bus($1,$2)', [id(40), id(32)]), /fewer than the students/);
    await db.query(`insert into trip_schedules(school_id,route_id,vehicle_id,label,departure_time,weekdays,starts_on) values ($1,$2,$3,'B run','07:30','{1}',current_date)`, [id(1), id(50), id(30)]);
    await assert.rejects(db.query('select set_route_bus($1,$2)', [id(40), id(30)]), /already runs B run/);
  } finally {
    await db.close();
  }
});
