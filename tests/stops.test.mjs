import { readdir, readFile } from 'node:fs/promises';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';

test('stop check records a whole stop and parents can report a child is not travelling', async () => {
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
      db.exec(`reset role; set role authenticated; select set_config('request.jwt.claim.sub','${id(user)}',false);`);
    const owner = () => db.exec('reset role;');
    const rows = async (query, params) => (await db.query(query, params)).rows;
    const status = async () =>
      Object.fromEntries(
        (await rows('select student_id, status from riders order by student_id')).map((r) => [r.student_id, r.status]),
      );

    // Students 22-25 ride from stop A (41). 22-24 leave at B (42), 25 at C (43).
    await db.exec(`insert into schools(id,name,time_zone) values ('${id(1)}','Maplewood','UTC');
      insert into auth.users select i::uuid,now(),'hash' from unnest(array[${values(10, 12, 13, 15)}]) s(i);
      insert into profiles(id,school_id,name,email,role,setup_complete) values
      (${values(10, 1)},'Manager','manager@example.com','management',true),(${values(12, 1)},'Parent','parent@example.com','parent',true),
      (${values(13, 1)},'Attendant','attendant@example.com','attendant',true),(${values(15, 1)},'Other parent','other@example.com','parent',true);
      insert into classes(id,school_id,name) values (${values(20, 1)},'Class 8A');
      insert into students(id,school_id,class_id,name) values (${values(22, 1, 20)},'Asha'),(${values(23, 1, 20)},'Ben'),
        (${values(24, 1, 20)},'Cara'),(${values(25, 1, 20)},'Dev');
      insert into guardians(school_id,student_id,guardian_id) values (${values(1, 22, 12)}),(${values(1, 23, 12)});
      insert into vehicles(id,school_id,label,plate,seats) values (${values(30, 1)},'Bus 07','0707',20);
      insert into routes(id,school_id,name) values (${values(40, 1)},'Oak route');
      insert into route_stops(id,school_id,route_id,name,sequence,lat,lng) values
        (${values(41, 1, 40)},'A',1,45.50,-122.65),(${values(42, 1, 40)},'B',2,45.52,-122.63),(${values(43, 1, 40)},'C',3,45.54,-122.61);
      insert into trips(id,school_id,route_id,vehicle_id,attendant_id,label,service_date,departure_time)
        values (${values(50, 1, 40, 30, 13)},'Morning',current_date,'07:30');
      insert into riders(school_id,trip_id,student_id,pickup_stop_id,dropoff_stop_id) values
        (${values(1, 50, 22, 41, 42)}),(${values(1, 50, 23, 41, 42)}),(${values(1, 50, 24, 41, 42)}),(${values(1, 50, 25, 41, 43)});`);
    const riderIds = Object.fromEntries(
      (await rows('select student_id, id from riders')).map((r) => [r.student_id, r.id]),
    );
    const rider = async (student) => riderIds[id(student)];

    // Parent reports Ben is not travelling; another parent cannot touch Asha's ride.
    await as(12);
    await db.query('select set_rider_absence($1,true)', [await rider(23)]);
    await as(15);
    await assert.rejects(db.query('select set_rider_absence($1,true)', [await rider(22)]), /cannot update/);
    await owner();
    assert.equal((await status())[id(23)], 'absent');
    assert.equal(
      (await rows(`select count(*)::int as n from notifications where user_id = $1 and title = 'Student not travelling'`, [id(13)]))[0].n,
      1,
    );
    // The parent can change their mind before pickup.
    await as(12);
    await db.query('select set_rider_absence($1,false)', [await rider(23)]);
    await db.query('select set_rider_absence($1,true)', [await rider(23)]);

    // Stop check needs a running trip.
    await as(13);
    await assert.rejects(db.query('select record_stop($1,$2,$3)', [id(50), id(41), []]), /Start the trip/);
    await db.query(`select change_trip_status($1,'running')`, [id(50)]);

    // At A, Cara is missing: one tap boards Asha and Dev, Cara is marked absent, Ben stays absent.
    const atA = (await rows('select record_stop($1,$2,$3) as r', [id(50), id(41), [await rider(24)]]))[0].r;
    assert.deepEqual(
      { boarded: atA.boarded, absent: atA.absent, dropped: atA.dropped, on_board: atA.on_board },
      { boarded: 2, absent: 1, dropped: 0, on_board: 2 },
    );
    await owner();
    assert.deepEqual(await status(), { [id(22)]: 'boarded', [id(23)]: 'absent', [id(24)]: 'absent', [id(25)]: 'boarded' });
    assert.equal((await rows('select next_stop_id from trips where id = $1', [id(50)]))[0].next_stop_id, id(42));
    // Asha's parent got a boarding notice; the pickup has passed, so Ben's absence is locked.
    assert.equal(
      (await rows(`select count(*)::int as n from notifications where user_id = $1 and title = 'Boarding recorded'`, [id(12)]))[0].n,
      1,
    );
    await as(12);
    await assert.rejects(db.query('select set_rider_absence($1,false)', [await rider(23)]), /already passed/);

    // At B everyone gets off: Asha is dropped. At C, Dev stays on, so the trip cannot be completed.
    await as(13);
    const atB = (await rows('select record_stop($1,$2,$3) as r', [id(50), id(42), []]))[0].r;
    assert.equal(atB.dropped, 1);
    const atC = (await rows('select record_stop($1,$2,$3) as r', [id(50), id(43), [await rider(25)]]))[0].r;
    assert.deepEqual({ dropped: atC.dropped, held: atC.held_on_board, on_board: atC.on_board }, { dropped: 0, held: 1, on_board: 1 });
    await assert.rejects(db.query(`select change_trip_status($1,'completed')`, [id(50)]), /remaining drop-offs/);
    await db.query(`select record_rider_status($1,'dropped_off')`, [await rider(25)]);
    await db.query(`select change_trip_status($1,'completed')`, [id(50)]);
  } finally {
    await db.close();
  }
});
