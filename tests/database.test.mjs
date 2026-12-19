import { readdir, readFile } from 'node:fs/promises';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';

test('migrations enforce roster chat membership, sibling trips, and dispatch transitions', async () => {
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
    const as = async (user) =>
      db.exec(
        `reset role; set role authenticated; select set_config('request.jwt.claim.sub','${id(user)}',false);`,
      );
    const owner = () => db.exec('reset role;');
    const visible = async (query) => (await db.query(query)).rows;
    await db.exec(`insert into schools(id,name) values ('${id(1)}','Maplewood'),('${id(2)}','Other school');
      insert into auth.users select i::uuid,now(),'hash' from unnest(array[${values(10, 11, 12, 13, 14, 15, 16, 17)}]) s(i);
      insert into profiles(id,school_id,name,email,role,setup_complete) values
      (${values(10, 1)},'Manager','manager@example.com','management',true),(${values(11, 1)},'Teacher','teacher@example.com','teacher',true),
      (${values(12, 1)},'Parent','parent@example.com','parent',true),(${values(13, 1)},'Attendant','attendant@example.com','attendant',true),
      (${values(14, 1)},'Driver','driver@example.com','driver',true),(${values(15, 2)},'Outsider','outsider@example.com','management',true),
      (${values(16, 1)},'New parent','new@example.com','parent',true),(${values(17, 1)},'Pending','pending@example.com','parent',false);
      insert into classes(id,school_id,teacher_id,name) values (${values(20, 1, 11)},'Class 8A'),(${values(21, 1, 11)},'Class 11B');
      insert into students(id,school_id,class_id,name) values (${values(22, 1, 20)},'First child'),(${values(23, 1, 21)},'Second child');
      insert into guardians(school_id,student_id,guardian_id) values (${values(1, 22, 12)}),(${values(1, 23, 12)});
      insert into vehicles(id,school_id,label,plate,seats) values (${values(30, 1)},'Bus 07','0707',20),(${values(31, 1)},'Van 03','0303',12);
      insert into routes(id,school_id,name) values (${values(40, 1)},'Oak route');
      insert into route_stops(id,school_id,route_id,name,sequence,lat,lng) values (${values(41, 1, 40)},'School',1,45.50,-122.65),(${values(42, 1, 40)},'Oak',2,45.52,-122.63);
      insert into trips(id,school_id,route_id,vehicle_id,driver_id,attendant_id,label,service_date,departure_time) values
      (${values(50, 1, 40, 30, 14, 13)},'Regular',current_date,'15:00'),(${values(51, 1, 40, 31, 14, 13)},'Special class',current_date,'16:30');
      insert into riders(id,school_id,trip_id,student_id,pickup_stop_id,dropoff_stop_id) values (${values(60, 1, 50, 22, 41, 42)}),(${values(61, 1, 51, 23, 41, 42)});`);

    await db.query('select register_push_subscription($1,$2,$3)', [
      id(12),
      'https://fcm.googleapis.com/fcm/send/test-fixture',
      { endpoint: 'https://fcm.googleapis.com/fcm/send/test-fixture' },
    ]);
    await as(12);
    const snapshot = (await visible('select dashboard_snapshot() as data'))[0].data;
    assert.equal(snapshot.students.length, 2);
    assert.equal(snapshot.trips.length, 2);
    assert.equal(snapshot.rooms.length, 4);
    await assert.rejects(
      db.query(
        `insert into vehicles(school_id,label,plate,seats) values ('${id(1)}','Tampered','whatever',12)`,
      ),
    );
    await as(11);
    assert.equal((await visible('select * from rooms')).length, 2);
    const room = (await visible("select id from rooms where name='Class 8A'"))[0].id;
    await db.query('select send_message($1,$2,$3)', [room, 'School gate update', id(80)]);
    await owner();
    assert.equal((await visible('select * from claim_push_deliveries(10)')).length, 1);
    assert.equal((await visible('select * from claim_push_deliveries(10)')).length, 0);
    await db.query('select send_message($1,$2,$3)', [room, 'School gate update', id(80)]);
    await as(12);
    assert.equal((await visible('select body from messages')).length, 1);
    assert.equal((await visible("select kind from notifications where kind='chat'")).length, 1);
    await assert.rejects(db.query('select record_rider_status($1,$2)', [id(60), 'dropped_off']));
    await as(15);
    assert.equal((await visible('select body from messages')).length, 0);
    await assert.rejects(db.query('select send_message($1,$2,$3)', [room, 'Unauthorized', id(81)]));
    await as(17);
    assert.equal((await visible('select * from classes')).length, 0);
    await owner();
    await db.query(
      `insert into guardians(school_id,student_id,guardian_id) values (${values(1, 22, 16)})`,
    );
    await as(16);
    assert.equal((await visible('select * from messages')).length, 0);
    await as(11);
    await db.query('select record_rider_status($1,$2)', [id(60), 'boarded']);
    await assert.rejects(db.query('select record_rider_status($1,$2)', [id(60), 'dropped_off']));
    await as(13);
    await db.query('select change_trip_status($1,$2)', [id(50), 'running']);
    await db.query('select advance_stop($1,$2)', [id(50), id(41)]);
    await assert.rejects(db.query('select change_trip_status($1,$2)', [id(50), 'completed']));
    await owner();
    const logged = await visible(
      `select save_gps('${id(50)}','${id(30)}',45.51,-122.64,now() - interval '10 seconds') as ok`,
    );
    assert.equal(logged[0].ok, true);
    const older = await visible(
      `select save_gps('${id(50)}','${id(30)}',45.50,-122.65,now() - interval '1 minute') as ok`,
    );
    assert.equal(older[0].ok, false);
    await as(12);
    await assert.rejects(db.query('select save_staff_gps($1,$2,45.51,-122.64,now())', [id(50), id(30)]));
    await as(13);
    assert.equal(
      (await db.query('select save_staff_gps($1,$2,45.51,-122.64,now()) as ok', [id(50), id(30)]))
        .rows[0].ok,
      true,
    );
    await assert.rejects(db.query('select save_staff_gps($1,$2,45.51,-122.64,now())', [id(50), id(31)]));
    await db.query('select record_rider_status($1,$2)', [id(60), 'dropped_off']);
    await db.query('select change_trip_status($1,$2)', [id(50), 'completed']);
    await as(12);
    assert.equal(
      (await visible("select * from notifications where title='Drop-off confirmed'")).length,
      1,
    );
    const first = (await db.query('select confirm_home_arrival($1) as time', [id(60)])).rows[0].time;
    const second = (await db.query('select confirm_home_arrival($1) as time', [id(60)])).rows[0].time;
    assert.deepEqual(first, second);
    await assert.rejects(db.query('select confirm_home_arrival($1)', [id(61)]));
    assert.equal((await visible('select * from trip_positions')).length, 0);

    await assert.rejects(db.query("select manage_staff_account($1,'attendant',false)", [id(13)]));
    await as(15);
    await assert.rejects(db.query("select manage_staff_account($1,'attendant',false)", [id(13)]));
    await owner();
    await db.query('select register_push_subscription($1,$2,$3)', [
      id(13),
      'https://fcm.googleapis.com/fcm/send/staff-fixture',
      { endpoint: 'https://fcm.googleapis.com/fcm/send/staff-fixture' },
    ]);
    await as(10);
    await assert.rejects(db.query("select manage_staff_account($1,'management',true)", [id(13)]));
    await assert.rejects(db.query("select manage_staff_account($1,'teacher',true)", [id(13)]));
    await db.query("select manage_staff_account($1,'attendant',false)", [id(13)]);
    await db.query("select manage_staff_account($1,'attendant',false)", [id(13)]);
    await assert.rejects(db.query("select change_trip_status($1,'running')", [id(51)]));
    await as(13);
    assert.equal((await visible('select * from trips')).length, 0);
    assert.equal((await visible('select * from rooms')).length, 0);
    await assert.rejects(db.query('select complete_setup()'));
    await owner();
    assert.equal(
      (await db.query('select * from push_subscriptions where user_id = $1', [id(13)])).rows.length,
      0,
    );
    assert.equal((await visible('select * from staff_account_events')).length, 1);
    await as(10);
    await db.query('select set_trip_crew($1,$2,null)', [id(51), id(14)]);
    await db.query("select manage_staff_account($1,'teacher',true)", [id(13)]);
    await db.query('select set_class_teacher($1,$2)', [id(20), id(13)]);
    // Saving the same teacher again, or renaming the class, must not fail.
    await db.query('select set_class_teacher($1,$2)', [id(20), id(13)]);
    await owner();
    await db.query("update classes set name = name || ' ' where id = $1", [id(20)]);
    await db.query("update classes set name = trim(name) where id = $1", [id(20)]);
    await as(10);
    await as(13);
    assert.equal((await visible('select * from classes')).length, 1);
    assert.equal((await visible('select * from rooms')).length, 1);

    await as(11);
    await assert.rejects(
      db.query("select queue_staff_invitation('New driver','newdriver@example.com','driver')"),
    );
    await as(10);
    const queued = (
      await db.query(
        "select queue_staff_invitation('New driver','newdriver@example.com','driver') as id",
      )
    ).rows[0].id;
    assert.ok(queued);
    await db.query("select queue_staff_invitation('New driver','newdriver@example.com','driver')");
    // Management sees the queued invitation in its dashboard data; other roles do not.
    const listed = (await db.query('select dashboard_snapshot() as data')).rows[0].data.staff_invitations;
    assert.deepEqual(
      listed.map((item) => [item.email, item.status]),
      [['newdriver@example.com', 'pending']],
    );
    await as(11);
    assert.equal((await db.query('select * from my_staff_invitations()')).rows.length, 0);
    await as(10);
    await owner();
    const delivery = (await db.query('select * from claim_staff_invitation($1)', [id(1)])).rows;
    assert.equal(delivery.length, 1);
    assert.equal(delivery[0].email, 'newdriver@example.com');
    assert.equal((await db.query('select * from claim_staff_invitation($1)', [id(1)])).rows.length, 0);
    await as(10);
    await assert.rejects(
      db.query("select queue_staff_invitation('New driver','newdriver@example.com','driver')"),
    );
    await owner();
    await db.query("update staff_invitations set status='sent' where id=$1", [queued]);
    await as(10);
    await db.query("select queue_staff_invitation('New driver','newdriver@example.com','driver')");
  } finally {
    await db.close();
  }
});
