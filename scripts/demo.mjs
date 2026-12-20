// Demo data for ClickfieldAI: 4 buses, 4 Erode routes, 2 classes of 40 students, a parent per
// student, and a driver and attender per bus. Every demo account signs in with DEMO_PASSWORD.
//
//   node scripts/demo.mjs seed                     create or refresh the demo data
//   node scripts/demo.mjs seed --remove-old-crew   also delete drivers/attendants that are not demo accounts
//   node scripts/demo.mjs clear                    delete everything the seed created
//
// Reads NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, DEMO_PASSWORD and (optionally)
// INVITATION_SCHOOL_ID from .env.local. Demo accounts are created already confirmed, so no
// invitation or sign-in code emails are sent.

import { readFileSync, writeFileSync } from 'node:fs';
import { createClient } from '@supabase/supabase-js';

const env = { ...readEnv('.env.local'), ...process.env };
const domain = 'demo.clickfieldai.com';
// Demo accounts from before the rename; removed by clear and never treated as real crew.
const oldDomains = ['schoollane.test', 'clickfieldai.test'];
const demoFilter = [domain, ...oldDomains].map((d) => `email.like.*@${d}`).join(',');
const db = createClient(env.NEXT_PUBLIC_SUPABASE_URL ?? '', env.SUPABASE_SERVICE_ROLE_KEY ?? '', {
  auth: { persistSession: false, autoRefreshToken: false },
});

const school = { name: 'ClickfieldAI Campus, Teachers Colony', lat: 11.33221, lng: 77.70634 };
const buses = [
  {
    key: 'A', plate: 'TN 33 SL 1001', color: '#2563eb', route: 'Route A · Chithode',
    stops: [['Chithode', 11.39548, 77.65808], ['Villarasampatti', 11.34777, 77.67079], ['Manikkampalayam', 11.35234, 77.69809], ['Kumalankuttai', 11.33488, 77.70085]],
  },
  {
    key: 'B', plate: 'TN 33 SL 1002', color: '#16a34a', route: 'Route B · Pallipalayam',
    stops: [['Pallipalayam', 11.36524, 77.74826], ['Erode Bus Stand', 11.34685, 77.72], ['Periyar Nagar', 11.33435, 77.72516], ['Sampath Nagar', 11.33808, 77.70752]],
  },
  {
    key: 'C', plate: 'TN 33 SL 1003', color: '#ea580c', route: 'Route C · Nasiyanur',
    stops: [['Nasiyanur', 11.33894, 77.63917], ['Thindal', 11.31975, 77.67594], ['Rangampalayam', 11.30611, 77.69902], ['Muthampalayam', 11.31396, 77.69958]],
  },
  {
    key: 'D', plate: 'TN 33 SL 1004', color: '#9333ea', route: 'Route D · Lakkapuram',
    stops: [['Lakkapuram', 11.30506, 77.75603], ['Solar', 11.31943, 77.75199], ['Moolapalayam', 11.31568, 77.72682], ['Erode Junction', 11.32863, 77.72579], ['Surampatti', 11.32781, 77.71074]],
  },
];
const classes = [
  { name: '5th A', teacher: '5th A Teacher', email: `class5a.teacher@${domain}` },
  { name: '6th A', teacher: '6th A Teacher', email: `class6a.teacher@${domain}` },
];
const firstNames = (
  'Aarav Diya Arjun Kavya Vikram Ananya Karthik Meera Rohan Ishita Pranav Nila Surya Harini Aditya Keerthana ' +
  'Siddharth Lakshmi Rahul Divya Naveen Pooja Ashwin Sneha Gautham Sanjana Vishal Swetha Hari Nandhini Kishore Priya ' +
  'Dhruv Yazhini Bharath Aishwarya Mithun Janani Sabari Kaviya Varun Shruthi Akash Mahalakshmi Ajay Deepika Tarun ' +
  'Sowmya Nikhil Revathi Saran Abinaya Manoj Bhavana Vignesh Charulatha Yuvan Dharshini Kavin Gayathri Sriram ' +
  'Madhumitha Lokesh Pavithra Ezhil Roshini Mukilan Tanvi Praveen Vaishnavi Dinesh Iniya Gokul Anjali Jeeva Monisha ' +
  'Santhosh Oviya Kabilan Thenmozhi'
).split(' ');
const surnames = (
  'Kumar Raman Subramanian Krishnan Natarajan Shanmugam Velu Murugesan Palanisamy Senthil Rajendran Sundaram ' +
  'Ganesan Arumugam Balasubramaniam Venkatesan Saravanan Chandran Ramasamy Periyasamy'
).split(' ');
const parentNames = (
  'Senthil Lakshmi Murugan Kavitha Ramesh Selvi Suresh Malathi Prakash Revathi Kannan Geetha Mohan Vasanthi Rajesh ' +
  'Sumathi Baskar Anitha Elango Jayanthi Sivakumar Meena Gopal Uma Saravanan Bhuvana Ravi Chitra Dhanapal Kalaivani ' +
  'Kumaresan Shanthi Palani Deepa Velmurugan Amudha Sathish Rani Arul Vimala'
).split(' ');

const crew = buses.flatMap((bus) => [
  { name: `Bus ${bus.key} Driver`, email: `bus${bus.key.toLowerCase()}.driver@${domain}`, role: 'driver', bus: bus.key },
  { name: `Bus ${bus.key} Attender`, email: `bus${bus.key.toLowerCase()}.attender@${domain}`, role: 'attendant', bus: bus.key },
]);
// 40 students per class. Roll 1-10 ride Bus A, 11-20 Bus B, 21-30 Bus C, 31-40 Bus D,
// so every bus carries 10 children from each class (20 in total).
const students = classes.flatMap((group, classIndex) =>
  Array.from({ length: 40 }, (_, index) => {
    const n = classIndex * 40 + index;
    const surname = surnames[n % surnames.length];
    const first = firstNames[n];
    const bus = buses[Math.floor(index / 10)];
    return {
      className: group.name,
      roll: String(index + 1),
      name: `${first} ${surname}`,
      parent: `${parentNames[n % parentNames.length]} ${surname}`,
      email: `${first.toLowerCase()}.parent@${domain}`,
      bus: bus.key,
      stop: (index % 10) % bus.stops.length,
    };
  }),
);

const command = process.argv[2] ?? 'seed';
try {
  if (!env.NEXT_PUBLIC_SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY)
    throw new Error('Set NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in .env.local.');
  if (new Set(firstNames).size !== 80) throw new Error('The student first names must be 80 unique names.');
  const schoolRow = await findSchool();
  if (command === 'clear') await clear(schoolRow);
  else if (command === 'seed') await seed(schoolRow, process.argv.includes('--remove-old-crew'));
  else throw new Error(`Unknown command "${command}". Use seed or clear.`);
} catch (failure) {
  console.error(`\n✖ ${failure instanceof Error ? failure.message : failure}`);
  process.exit(1);
}

// ---------------------------------------------------------------------------

async function seed(schoolRow, removeOldCrew) {
  const password = env.DEMO_PASSWORD ?? '';
  if (password.length < 6) throw new Error('Set DEMO_PASSWORD (at least 6 characters) in .env.local.');
  const schoolId = schoolRow.id;
  console.log(`School: ${schoolRow.name.trim()} (${schoolRow.time_zone})`);

  if (removeOldCrew) await removeCrew(schoolId);

  step('Staff accounts');
  const people = new Map();
  for (const person of [...crew, ...classes.map((c) => ({ name: c.teacher, email: c.email, role: 'teacher' }))])
    people.set(person.email, await account(schoolId, person.email, person.name, person.role, password));
  console.log(`  ${people.size} staff accounts ready`);

  step('Buses and routes');
  const vehicles = new Map();
  const routes = new Map();
  for (const bus of buses) {
    vehicles.set(bus.key, await vehicle(schoolId, bus));
    routes.set(bus.key, await route(schoolId, bus));
    const stops = routes.get(bus.key).stops;
    console.log(`  Bus ${bus.key} · ${bus.route}: ${stops.length} stops${routes.get(bus.key).roads ? ', road path saved' : ', straight lines'}`);
  }

  step('Classes and students');
  const classIds = new Map();
  for (const group of classes) classIds.set(group.name, await schoolClass(schoolId, group, people.get(group.email)));
  const existing = await rows(
    db.from('students').select('id,name,class_id').eq('school_id', schoolId).in('class_id', [...classIds.values()]),
  );
  const studentIds = new Map(existing.map((row) => [`${row.class_id}:${row.name}`, row.id]));
  const missing = students.filter((s) => !studentIds.has(`${classIds.get(s.className)}:${s.name}`));
  if (missing.length) {
    const created = await rows(
      db
        .from('students')
        .insert(missing.map((s) => ({ school_id: schoolId, class_id: classIds.get(s.className), name: s.name, roll_number: s.roll })))
        .select('id,name,class_id'),
    );
    for (const row of created) studentIds.set(`${row.class_id}:${row.name}`, row.id);
  }
  for (const s of students) s.id = studentIds.get(`${classIds.get(s.className)}:${s.name}`);
  console.log(`  ${classes.length} classes, ${students.length} students (${missing.length} new)`);

  step('Parent accounts');
  let done = 0;
  for (let start = 0; start < students.length; start += 8) {
    await Promise.all(
      students.slice(start, start + 8).map(async (s) => {
        s.parentId = await account(schoolId, s.email, s.parent, 'parent', password);
        done++;
      }),
    );
    process.stdout.write(`\r  ${done}/${students.length} parents`);
  }
  await must(
    db
      .from('guardians')
      .upsert(
        students.map((s) => ({ school_id: schoolId, student_id: s.id, guardian_id: s.parentId })),
        { onConflict: 'student_id,guardian_id', ignoreDuplicates: true },
      ),
  );
  console.log('\n  every student linked to their parent');

  step('Weekly schedules');
  const today = localDate(schoolRow.time_zone);
  for (const bus of buses) {
    const driver = people.get(`bus${bus.key.toLowerCase()}.driver@${domain}`);
    const attender = people.get(`bus${bus.key.toLowerCase()}.attender@${domain}`);
    const plan = await schedule(schoolId, bus, vehicles.get(bus.key), routes.get(bus.key), driver, attender, today);
    const stops = routes.get(bus.key).stops;
    const schoolStop = stops[stops.length - 1];
    await must(
      db.from('schedule_riders').upsert(
        students
          .filter((s) => s.bus === bus.key)
          .map((s) => ({
            school_id: schoolId,
            schedule_id: plan,
            student_id: s.id,
            pickup_stop_id: stops[s.stop].id,
            dropoff_stop_id: schoolStop.id,
          })),
        { onConflict: 'schedule_id,student_id', ignoreDuplicates: true },
      ),
    );
    console.log(`  Bus ${bus.key} morning run, 07:30 every day, 20 students`);
  }
  const generated = await db.rpc('generate_school_trips', { target_school: schoolId, horizon_days: 2 });
  if (generated.error) throw new Error(`Trips could not be generated: ${generated.error.message}`);
  console.log(`  ${generated.data.trips} upcoming trips created`);

  writeLogins(schoolRow);
  console.log('\n✔ Demo data is ready. Sign-in list: docs/demo-accounts.md');
  console.log('  Sign in as management, open Live fleet, and use the Demo simulator panel.');
}

async function clear(schoolRow) {
  const schoolId = schoolRow.id;
  const vehicleIds = (await rows(db.from('vehicles').select('id').eq('school_id', schoolId).in('plate', buses.map((b) => b.plate)))).map((r) => r.id);
  const routeIds = (await rows(db.from('routes').select('id').eq('school_id', schoolId).in('name', buses.map((b) => b.route)))).map((r) => r.id);
  const classIds = (await rows(db.from('classes').select('id').eq('school_id', schoolId).in('name', classes.map((c) => c.name)))).map((r) => r.id);
  const studentIds = classIds.length
    ? (await rows(db.from('students').select('id').in('class_id', classIds))).map((r) => r.id)
    : [];

  step('Trips');
  const tripIds = [
    ...new Set([
      ...(vehicleIds.length ? await rows(db.from('trips').select('id').in('vehicle_id', vehicleIds)) : []),
      ...(routeIds.length ? await rows(db.from('trips').select('id').in('route_id', routeIds)) : []),
    ].map((r) => r.id)),
  ];
  for (const ids of chunks(tripIds)) await must(db.from('riders').delete().in('trip_id', ids));
  for (const ids of chunks(studentIds)) await must(db.from('riders').delete().in('student_id', ids));
  for (const ids of chunks(tripIds)) await must(db.from('trips').delete().in('id', ids));
  if (vehicleIds.length) await must(db.from('trip_schedules').delete().in('vehicle_id', vehicleIds));
  if (routeIds.length) await must(db.from('trip_schedules').delete().in('route_id', routeIds));
  console.log(`  ${tripIds.length} trips removed`);

  step('Students and classes');
  for (const ids of chunks(studentIds)) {
    await must(db.from('parent_invites').delete().in('student_id', ids));
    await must(db.from('students').delete().in('id', ids));
  }
  const rooms = [
    ...(classIds.length ? await rows(db.from('rooms').select('id').in('class_id', classIds)) : []),
    ...(vehicleIds.length ? await rows(db.from('rooms').select('id').in('vehicle_id', vehicleIds)) : []),
  ].map((r) => r.id);
  if (rooms.length) {
    await must(db.from('messages').delete().in('room_id', rooms));
    await must(db.from('rooms').delete().in('id', rooms));
  }
  if (classIds.length) await must(db.from('classes').delete().in('id', classIds));
  console.log(`  ${studentIds.length} students and ${classIds.length} classes removed`);

  step('Buses and routes');
  if (vehicleIds.length) await must(db.from('vehicles').delete().in('id', vehicleIds));
  if (routeIds.length) await must(db.from('routes').delete().in('id', routeIds));
  console.log(`  ${vehicleIds.length} buses and ${routeIds.length} routes removed`);

  step('Demo accounts');
  const accounts = await rows(db.from('profiles').select('id').eq('school_id', schoolId).or(demoFilter));
  for (const { id } of accounts) await deleteAccount(id);
  console.log(`  ${accounts.length} accounts removed`);
  console.log('\n✔ Demo data cleared.');
}

// Deletes drivers and attendants that are not demo accounts (and their unused invitations).
async function removeCrew(schoolId) {
  step('Removing previous drivers and attendants');
  const old = await rows(
    db.from('profiles').select('id,name,email').eq('school_id', schoolId).in('role', ['driver', 'attendant']).not('email', 'like', `%@${domain}`).not('email', 'like', `%@${oldDomains[0]}`).not('email', 'like', `%@${oldDomains[1]}`),
  );
  for (const person of old) {
    const busy = await rows(db.from('trips').select('id').eq('status', 'running').or(`driver_id.eq.${person.id},attendant_id.eq.${person.id}`));
    if (busy.length) throw new Error(`${person.name} is on a running trip. Complete it first.`);
    for (const column of ['driver_id', 'attendant_id']) {
      await must(db.from('trips').update({ [column]: null }).eq(column, person.id));
      await must(db.from('trip_schedules').update({ [column]: null }).eq(column, person.id));
    }
    await must(db.from('staff_invitations').delete().eq('school_id', schoolId).eq('email', person.email));
    await deleteAccount(person.id);
    console.log(`  removed ${person.name}`);
  }
  if (!old.length) console.log('  none found');
}

async function deleteAccount(id) {
  for (const column of ['recorded_by', 'home_confirmed_by', 'absence_reported_by'])
    await must(db.from('riders').update({ [column]: null }).eq(column, id));
  await must(db.from('messages').delete().eq('author_id', id));
  // The audit table is closed to the service key; it only has rows for role changes made in the app.
  const audit = await db.from('staff_account_events').delete().or(`staff_id.eq.${id},actor_id.eq.${id}`);
  if (audit.error && !/permission denied/i.test(audit.error.message)) throw new Error(audit.error.message);
  const result = await db.auth.admin.deleteUser(id);
  if (result.error && !/not.*found/i.test(result.error.message)) throw new Error(`Account delete failed: ${result.error.message}`);
  await must(db.from('profiles').delete().eq('id', id));
}

// ---------------------------------------------------------------------------

async function account(schoolId, email, name, role, password) {
  const profile = await one(db.from('profiles').select('id,school_id,role').eq('email', email));
  if (profile && profile.school_id !== schoolId) throw new Error(`${email} belongs to another school.`);
  let id = profile?.id;
  if (!id) {
    const created = await db.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { name } });
    if (created.error) {
      id = await findAuthUser(email);
      if (!id) throw new Error(`Could not create ${email}: ${created.error.message}`);
    } else id = created.data.user.id;
  }
  // Re-apply the password every run so the shared demo password always works.
  const updated = await db.auth.admin.updateUserById(id, { password, email_confirm: true });
  if (updated.error) throw new Error(`Could not set the password for ${email}: ${updated.error.message}`);
  await must(
    db.from('profiles').upsert({ id, school_id: schoolId, name, email, role, setup_complete: true, disabled_at: null }, { onConflict: 'id' }),
  );
  return id;
}

async function findAuthUser(email) {
  for (let page = 1; page < 50; page++) {
    const result = await db.auth.admin.listUsers({ page, perPage: 200 });
    if (result.error) throw new Error(result.error.message);
    const match = result.data.users.find((user) => user.email?.toLowerCase() === email);
    if (match) return match.id;
    if (result.data.users.length < 200) return null;
  }
  return null;
}

async function vehicle(schoolId, bus) {
  const label = `Bus ${bus.key}`;
  const found = await one(db.from('vehicles').select('id').eq('school_id', schoolId).eq('plate', bus.plate));
  if (found) {
    await must(db.from('vehicles').update({ label, seats: 40, available: true }).eq('id', found.id));
    return found.id;
  }
  const clash = await one(db.from('vehicles').select('id').eq('school_id', schoolId).eq('label', label));
  if (clash) throw new Error(`A vehicle named "${label}" already exists with another plate. Rename it first.`);
  return (await created(db.from('vehicles').insert({ school_id: schoolId, label, plate: bus.plate, seats: 40, available: true }).select('id'))).id;
}

async function route(schoolId, bus) {
  let found = await one(db.from('routes').select('id,path').eq('school_id', schoolId).eq('name', bus.route));
  if (!found) found = await created(db.from('routes').insert({ school_id: schoolId, name: bus.route, color: bus.color }).select('id,path'));
  let stops = await rows(db.from('route_stops').select('id,name,sequence,lat,lng').eq('route_id', found.id).order('sequence'));
  const planned = [...bus.stops.map(([name, lat, lng]) => ({ name, lat, lng })), school];
  if (stops.length !== planned.length) {
    if (stops.length) throw new Error(`${bus.route} already has different stops. Run "clear" first.`);
    // Snap every stop onto the road network so the bus pin sits on the street at each stop.
    const roads = await roadPath(planned);
    const placed = planned.map((stop, index) => ({ ...stop, ...(roads?.snapped[index] ?? {}) }));
    stops = await rows(
      db
        .from('route_stops')
        .insert(placed.map((stop, index) => ({ school_id: schoolId, route_id: found.id, name: stop.name, sequence: index + 1, lat: stop.lat, lng: stop.lng })))
        .select('id,name,sequence,lat,lng')
        .order('sequence'),
    );
    if (roads) await db.rpc('save_route_path', { target_route: found.id, route_path: roads.path });
    found.path = roads?.path ?? null;
  } else if (!found.path) {
    const roads = await roadPath(stops);
    if (roads) await db.rpc('save_route_path', { target_route: found.id, route_path: roads.path });
    found.path = roads?.path ?? null;
  }
  return { id: found.id, stops, roads: !!found.path };
}

// Road-following path through the stops from the public OSRM server (straight lines if it is down).
async function roadPath(points) {
  try {
    const coordinates = points.map((p) => `${p.lng.toFixed(6)},${p.lat.toFixed(6)}`).join(';');
    const response = await fetch(`https://router.project-osrm.org/route/v1/driving/${coordinates}?geometries=geojson&overview=full`, {
      signal: AbortSignal.timeout(15000),
    });
    const body = await response.json();
    if (body.code !== 'Ok') return null;
    const path = [];
    for (const [lng, lat] of body.routes[0].geometry.coordinates) {
      const last = path[path.length - 1];
      if (!last || Math.abs(last[0] - lat) > 0.00002 || Math.abs(last[1] - lng) > 0.00002)
        path.push([Number(lat.toFixed(5)), Number(lng.toFixed(5))]);
    }
    const snapped = body.waypoints.map((w) => ({ lat: Number(w.location[1].toFixed(6)), lng: Number(w.location[0].toFixed(6)) }));
    return path.length >= 2 ? { path, snapped } : null;
  } catch {
    return null;
  }
}

async function schoolClass(schoolId, group, teacherId) {
  const found = await one(db.from('classes').select('id,teacher_id').eq('school_id', schoolId).eq('name', group.name));
  if (!found) return (await created(db.from('classes').insert({ school_id: schoolId, name: group.name, teacher_id: teacherId }).select('id'))).id;
  if (found.teacher_id !== teacherId) await must(db.from('classes').update({ teacher_id: teacherId }).eq('id', found.id));
  return found.id;
}

async function schedule(schoolId, bus, vehicleId, routeRow, driverId, attenderId, today) {
  // Each demo route is driven by its own bus every day.
  await must(db.from("routes").update({ vehicle_id: vehicleId }).eq("id", routeRow.id));
  const label = `Bus ${bus.key} morning run`;
  const found = await one(db.from('trip_schedules').select('id').eq('school_id', schoolId).eq('vehicle_id', vehicleId).eq('label', label));
  const values = {
    route_id: routeRow.id, driver_id: driverId, attendant_id: attenderId,
    departure_time: '07:30', weekdays: [1, 2, 3, 4, 5, 6, 7], active: true,
  };
  if (found) {
    await must(db.from('trip_schedules').update(values).eq('id', found.id));
    return found.id;
  }
  return (await created(db.from('trip_schedules').insert({ school_id: schoolId, vehicle_id: vehicleId, label, starts_on: today, ...values }).select('id'))).id;
}

function writeLogins(schoolRow) {
  const lines = [
    '# ClickfieldAI demo accounts',
    '',
    `School: **${schoolRow.name.trim()}**. Every account below signs in with the demo password`,
    '(`DEMO_PASSWORD` in `.env.local`) using **Sign in with password**. No emails are sent to these',
    `addresses: the accounts were created already confirmed.`,
    '',
    'Created by `node scripts/demo.mjs seed`. Remove everything with `node scripts/demo.mjs clear`.',
    '',
    'Management: sign in with your own management account and open **Live fleet** for the Demo simulator.',
    '',
    '## Buses',
    '',
    '| Bus | Plate | Route (morning, to school) | Driver | Attender |',
    '|---|---|---|---|---|',
    ...buses.map(
      (b) =>
        `| Bus ${b.key} | ${b.plate} | ${[...b.stops.map((s) => s[0]), 'School'].join(' → ')} | bus${b.key.toLowerCase()}.driver@${domain} | bus${b.key.toLowerCase()}.attender@${domain} |`,
    ),
    '',
    '## Class teachers',
    '',
    '| Class | Teacher | Email |',
    '|---|---|---|',
    ...classes.map((c) => `| ${c.name} | ${c.teacher} | ${c.email} |`),
    '',
    '## Students and parents',
    '',
    '| Class | Roll | Student | Bus | Pickup stop | Parent | Parent email |',
    '|---|---|---|---|---|---|---|',
    ...students.map((s) => {
      const bus = buses.find((b) => b.key === s.bus);
      return `| ${s.className} | ${s.roll} | ${s.name} | Bus ${s.bus} | ${bus.stops[s.stop][0]} | ${s.parent} | ${s.email} |`;
    }),
    '',
  ];
  writeFileSync('docs/demo-accounts.md', lines.join('\n'));
}

// ---------------------------------------------------------------------------

async function findSchool() {
  const query = db.from('schools').select('id,name,time_zone');
  const list = await rows(env.INVITATION_SCHOOL_ID ? query.eq('id', env.INVITATION_SCHOOL_ID) : query);
  if (list.length !== 1) throw new Error('Set INVITATION_SCHOOL_ID in .env.local to the school that should get the demo data.');
  return list[0];
}

function localDate(zone) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}

function step(title) {
  console.log(`\n${title}`);
}

function chunks(list, size = 100) {
  const out = [];
  for (let start = 0; start < list.length; start += size) out.push(list.slice(start, start + size));
  return out;
}

async function rows(query) {
  const result = await query;
  if (result.error) throw new Error(result.error.message);
  return result.data ?? [];
}

async function one(query) {
  return (await rows(query.limit(1)))[0] ?? null;
}

async function created(query) {
  const result = await query.single();
  if (result.error) throw new Error(result.error.message);
  return result.data;
}

async function must(query) {
  const result = await query;
  if (result.error) throw new Error(result.error.message);
  return result;
}

function readEnv(file) {
  try {
    return Object.fromEntries(
      readFileSync(file, 'utf8')
        .split(/\r?\n/)
        .filter((line) => /^[A-Z_][A-Z0-9_]*=/.test(line))
        .map((line) => {
          const at = line.indexOf('=');
          return [line.slice(0, at), line.slice(at + 1).trim().replace(/^["']|["']$/g, '')];
        }),
    );
  } catch {
    return {};
  }
}
