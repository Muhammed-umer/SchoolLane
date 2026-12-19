import { readdir, readFile } from 'node:fs/promises';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';

test('parent roster queue deduplicates, claims once, and reports status to the class teacher only', async () => {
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

    await db.exec(`insert into schools(id,name) values ('${id(1)}','Maplewood');
      insert into auth.users select i::uuid,now(),'hash' from unnest(array[${values(10, 11, 12)}]) s(i);
      insert into profiles(id,school_id,name,email,role,setup_complete) values
      (${values(10, 1)},'Manager','manager@example.com','management',true),(${values(11, 1)},'Teacher','teacher@example.com','teacher',true),
      (${values(12, 1)},'Other teacher','other@example.com','teacher',true);
      insert into classes(id,school_id,teacher_id,name) values (${values(20, 1, 11)},'Class 8A'),(${values(21, 1, 12)},'Class 9B');
      insert into students(id,school_id,class_id,name,roll_number) values (${values(22, 1, 20)},'Aisha','12'),(${values(23, 1, 20)},'Omar',null);`);
    await assert.rejects(db.query(`insert into students(school_id,class_id,name,roll_number) values ($1,$2,'Dup','12')`, [id(1), id(20)]));

    const queue = (email, student) =>
      rows('select queue_parent_invitation($1,$2,$3,$4,$5) as s', [id(1), email, 'Farah', student, id(11)]);
    assert.equal((await queue('farah@example.com', id(22)))[0].s, 'pending');
    assert.equal((await queue('farah@example.com', id(23)))[0].s, 'pending');
    assert.equal((await rows('select * from parent_invitations')).length, 1);
    assert.equal((await rows('select * from parent_invitation_students')).length, 2);

    const claimed = await rows('select * from claim_parent_invitation($1)', [id(1)]);
    assert.equal(claimed.length, 1);
    assert.equal((await rows('select * from claim_parent_invitation($1)', [id(1)])).length, 0);
    // Re-uploading while delivery is in progress or within 24 hours of sending does not resend.
    assert.equal((await queue('farah@example.com', id(22)))[0].s, 'processing');
    await db.query(`update parent_invitations set status='sent', sent_at=now()`);
    assert.equal((await queue('farah@example.com', id(22)))[0].s, 'sent');
    await db.query(`update parent_invitations set sent_at=now() - interval '2 days'`);
    assert.equal((await queue('farah@example.com', id(22)))[0].s, 'pending');

    await as(11);
    const visible = await rows('select * from class_parent_status()');
    assert.equal(visible.length, 2);
    assert.ok(visible.every((item) => item.email === 'farah@example.com'));
    const snapshot = (await rows('select dashboard_snapshot() as data'))[0].data;
    assert.equal(snapshot.parent_status.length, 2);
    assert.equal(snapshot.students.find((s) => s.name === 'Aisha').roll_number, '12');
    await assert.rejects(db.query('select * from parent_invitations'));
    await as(12);
    assert.equal((await rows('select * from class_parent_status()')).length, 0);
    await owner();
  } finally {
    await db.close();
  }
});
