import {
  appOrigin,
  emailPattern,
  serviceClient,
  sharedSecret,
  uuidPattern,
} from '../../../../lib/server';

export async function POST(request: Request) {
  const admin = serviceClient();
  const school = process.env.INVITATION_SCHOOL_ID;
  const origin = appOrigin();
  if (!admin || !school || !origin) return reply('The invitation import is unconfigured.', 503);
  if (!sharedSecret(request, process.env.INVITATION_IMPORT_SECRET)) return reply('Unauthorized.', 401);
  const input = await request.json().catch(() => null);
  const email = typeof input?.email === 'string' ? input.email.trim().toLowerCase() : '';
  const requestId = input?.requestId;
  const studentId = input?.studentId;
  let classId: string | undefined;
  try {
    classId = JSON.parse(process.env.INVITATION_SHEETS ?? '{}')[String(input?.sheetId)];
  } catch {
    return reply('The sheet mapping is invalid.', 503);
  }
  if (
    !classId ||
    !uuidPattern.test(classId) ||
    !uuidPattern.test(studentId) ||
    !uuidPattern.test(requestId) ||
    email.length > 254 ||
    !emailPattern.test(email)
  ) {
    return reply('Check the sheet mapping, student ID, and guardian email.', 400);
  }
  const lookup = await admin
    .from('students')
    .select('id')
    .eq('id', studentId)
    .eq('school_id', school)
    .eq('class_id', classId)
    .maybeSingle();
  if (lookup.error) return reply('The student could not be checked.', 500);
  if (!lookup.data) return reply('The student is outside this sheet’s class.', 403);

  const record = () =>
    admin
      .from('parent_invites')
      .select('*')
      .eq('school_id', school)
      .eq('student_id', studentId)
      .eq('email', email)
      .maybeSingle();
  if (input.action === 'sent') {
    const result = await admin
      .from('parent_invites')
      .update({ status: 'sent' })
      .eq('school_id', school)
      .eq('request_id', requestId)
      .eq('student_id', studentId)
      .eq('email', email)
      .in('status', ['prepared', 'sent'])
      .select('request_id')
      .maybeSingle();
    return result.data && !result.error
      ? Response.json({ sent: true })
      : reply('The send status could not be recorded.', 409);
  }

  const current = await record();
  if (current.error) return reply('The invitation could not be checked.', 500);
  if (current.data?.status === 'sent' && !input.resend) return Response.json({ action: 'linked' });
  if (current.data?.status === 'prepared' && !input.resend) return Response.json({ action: 'review' });
  if (current.data?.status === 'pending' && current.data.request_id !== requestId && !input.resend)
    return Response.json({ action: 'review' });
  if (!current.data) {
    const reserved = await admin
      .from('parent_invites')
      .insert({ school_id: school, student_id: studentId, email, request_id: requestId });
    if (reserved.error)
      return reply('The invitation is already processing or could not be reserved.', 409);
  } else if (input.resend) {
    const updated = await admin
      .from('parent_invites')
      .update({ request_id: requestId, status: 'pending' })
      .eq('school_id', school)
      .eq('student_id', studentId)
      .eq('email', email)
      .eq('request_id', current.data.request_id)
      .select('request_id')
      .maybeSingle();
    if (!updated.data || updated.error) return reply('The invitation is already processing.', 409);
  }

  const found = await admin
    .from('profiles')
    .select('id,role,setup_complete')
    .eq('school_id', school)
    .eq('email', email)
    .maybeSingle();
  if (found.error) return reply('The guardian account could not be checked.', 500);
  if (found.data && found.data.role !== 'parent')
    return reply('This email belongs to a staff account.', 409);
  let guardianId = found.data?.id;
  let activationCode: string | undefined;
  if (!guardianId) {
    const generated = await admin.auth.admin.generateLink({
      type: 'invite',
      email,
      options: { redirectTo: origin },
    });
    if (generated.error || !generated.data.user || !generated.data.properties.email_otp)
      return reply('The account invitation could not be prepared. Check the email in Supabase.', 409);
    guardianId = generated.data.user.id;
    const created = await admin
      .from('profiles')
      .insert({ id: guardianId, email, school_id: school, role: 'parent', name: 'Parent or guardian' });
    if (created.error) return reply('The guardian profile needs review in Supabase.', 500);
    activationCode = generated.data.properties.email_otp;
  } else if (input.resend && !found.data?.setup_complete) {
    const generated = await admin.auth.admin.generateLink({
      type: 'magiclink',
      email,
      options: { redirectTo: origin },
    });
    if (generated.error || !generated.data.properties.email_otp)
      return reply('The renewal code could not be generated.', 500);
    activationCode = generated.data.properties.email_otp;
  }
  const linked = await admin
    .from('guardians')
    .upsert(
      { school_id: school, student_id: studentId, guardian_id: guardianId },
      { onConflict: 'student_id,guardian_id', ignoreDuplicates: true },
    );
  if (linked.error) return reply('The guardian could not be linked. Please review the roster.', 500);
  const updated = await admin
    .from('parent_invites')
    .update({ profile_id: guardianId, status: activationCode ? 'prepared' : 'sent' })
    .eq('request_id', requestId)
    .eq('status', 'pending')
    .select('request_id')
    .maybeSingle();
  if (updated.error || !updated.data) return reply('The invitation needs review.', 500);
  return Response.json(
    activationCode ? { action: 'send', activationCode, portal: origin } : { action: 'linked' },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}

function reply(error: string, status: number) {
  return Response.json({ error }, { status });
}
