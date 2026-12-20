import { emailPattern, requestProfile, serviceClient, uuidPattern } from '../../../../lib/server';

export const maxDuration = 60;

// Class roster upload: the class teacher (or management) sends parsed rows of
// student name, optional roll number, optional parent name, and one or two parent emails.
type Row = { studentName?: unknown; rollNumber?: unknown; parentName?: unknown; emails?: unknown };
type Entry = { row: number; student: string; created?: boolean; error?: string; parents: Outcome[] };
type Outcome = { email: string; result: 'queued' | 'linked' | 'recent' | 'sending' | 'error'; message?: string };

const text = (value: unknown, max: number) =>
  typeof value === 'string' || typeof value === 'number' ? String(value).trim().slice(0, max) : '';

export async function POST(request: Request) {
  const admin = serviceClient();
  if (!admin) return reply('Parent invitations are unconfigured.', 503);
  const actor = await requestProfile(request, admin);
  if (!actor || !['management', 'teacher'].includes(actor.role))
    return reply('Teacher or management access is required.', 403);
  const input = await request.json().catch(() => null);
  const rows: Row[] = Array.isArray(input?.rows) ? input.rows : [];
  if (!uuidPattern.test(input?.classId ?? '') || !rows.length) return reply('Choose a class and a file with rows.', 400);
  if (rows.length > 300) return reply('Upload at most 300 rows at a time.', 400);

  const schoolClass = await admin
    .from('classes')
    .select('id,teacher_id')
    .eq('id', input.classId)
    .eq('school_id', actor.school_id)
    .maybeSingle();
  if (!schoolClass.data) return reply('Select a class from your school.', 404);
  if (actor.role === 'teacher' && schoolClass.data.teacher_id !== actor.id)
    return reply('You can upload parents only for your own classes.', 403);

  const roster = await admin
    .from('students')
    .select('id,name,roll_number')
    .eq('class_id', input.classId)
    .eq('school_id', actor.school_id);
  if (roster.error) return reply('The class roster could not be read.', 500);
  const students = roster.data;

  const allEmails = [
    ...new Set(
      rows.flatMap((row) => (Array.isArray(row.emails) ? row.emails : []).map((email) => text(email, 254).toLowerCase())),
    ),
  ].filter((email) => emailPattern.test(email));
  const accounts = allEmails.length
    ? await admin
        .from('profiles')
        .select('id,email,role,setup_complete,disabled_at')
        .eq('school_id', actor.school_id)
        .in('email', allEmails)
    : { data: [], error: null };
  if (accounts.error) return reply('Parent accounts could not be checked.', 500);
  const byEmail = new Map(accounts.data.map((account) => [account.email, account]));

  const results: Entry[] = [];
  for (const [index, row] of rows.entries()) {
    const name = text(row.studentName, 100);
    const roll = text(row.rollNumber, 20);
    const parentName = text(row.parentName, 100);
    const emails = [
      ...new Set((Array.isArray(row.emails) ? row.emails : []).map((email) => text(email, 254).toLowerCase()).filter(Boolean)),
    ].slice(0, 2);
    const entry: Entry = {
      row: index + 2,
      student: name,
      parents: [],
    };
    results.push(entry);
    if (!name) {
      entry.error = 'Student name is missing.';
      continue;
    }
    // A row without a parent email only adds (or updates) the student.
    const invalid = emails.find((email) => !emailPattern.test(email));
    if (invalid) {
      entry.error = `“${invalid}” is not a valid email.`;
      continue;
    }

    // Match by roll number first, then by exact name within the class.
    let student = roll ? students.find((item) => item.roll_number?.toLowerCase() === roll.toLowerCase()) : undefined;
    if (!student) {
      const named = students.filter((item) => item.name.toLowerCase() === name.toLowerCase());
      if (named.length > 1) {
        entry.error = 'Several students in this class share this name. Add roll numbers to tell them apart.';
        continue;
      }
      student = named[0];
      if (student && roll && student.roll_number && student.roll_number.toLowerCase() !== roll.toLowerCase()) {
        entry.error = `A student with this name already has roll number ${student.roll_number}.`;
        continue;
      }
    }
    if (!student) {
      const created = await admin
        .from('students')
        .insert({ school_id: actor.school_id, class_id: input.classId, name, roll_number: roll || null })
        .select('id,name,roll_number')
        .single();
      if (created.error) {
        entry.error = 'The student could not be added.';
        continue;
      }
      student = created.data;
      students.push(student);
      entry.created = true;
    } else if (roll && !student.roll_number) {
      await admin.from('students').update({ roll_number: roll }).eq('id', student.id);
      student.roll_number = roll;
    }

    for (const email of emails) {
      const account = byEmail.get(email);
      if (account && account.role !== 'parent') {
        entry.parents.push({ email, result: 'error', message: 'This email belongs to a staff account.' });
        continue;
      }
      if (account?.disabled_at) {
        entry.parents.push({ email, result: 'error', message: 'This parent account is suspended.' });
        continue;
      }
      if (account) {
        const linked = await admin
          .from('guardians')
          .upsert(
            { school_id: actor.school_id, student_id: student.id, guardian_id: account.id },
            { onConflict: 'student_id,guardian_id', ignoreDuplicates: true },
          );
        if (linked.error) {
          entry.parents.push({ email, result: 'error', message: 'The parent could not be linked.' });
          continue;
        }
        if (account.setup_complete) {
          entry.parents.push({ email, result: 'linked' });
          continue;
        }
      }
      const queued = await admin.rpc('queue_parent_invitation', {
        target_school: actor.school_id,
        parent_email: email,
        guardian_name: parentName || null,
        target_student: account ? null : student.id,
        requester: actor.id,
      });
      entry.parents.push(
        queued.error
          ? { email, result: 'error', message: 'The invitation could not be queued.' }
          : { email, result: queued.data === 'pending' ? 'queued' : queued.data === 'processing' ? 'sending' : 'recent' },
      );
    }
  }
  const count = (result: Outcome['result']) =>
    results.reduce((total, entry) => total + entry.parents.filter((item) => item.result === result).length, 0);
  return Response.json({
    results,
    summary: {
      queued: count('queued'),
      linked: count('linked'),
      recent: count('recent') + count('sending'),
      studentsAdded: results.filter((entry) => entry.created).length,
      errors: results.filter((entry) => entry.error).length + count('error'),
    },
  });
}

function reply(error: string, status: number) {
  return Response.json({ error }, { status });
}
