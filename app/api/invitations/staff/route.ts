import { emailPattern, explainProfile, serviceClient, uuidPattern } from '../../../../lib/server';

export async function POST(request: Request) {
  const admin = serviceClient();
  if (!admin) return Response.json({ error: 'Staff invitations are unconfigured.' }, { status: 503 });
  const { actor, reason } = await explainProfile(request, admin);
  if (!actor) return Response.json({ error: reason }, { status: 403 });
  if (actor.role !== 'management')
    return Response.json({ error: `Management access is required (your role is ${actor.role}).` }, { status: 403 });
  const input = await request.json().catch(() => null);
  const name = typeof input?.name === 'string' ? input.name.trim() : '';
  const email = typeof input?.email === 'string' ? input.email.trim().toLowerCase() : '';
  if (
    !name ||
    name.length > 100 ||
    email.length > 254 ||
    !emailPattern.test(email) ||
    !['teacher', 'driver', 'attendant'].includes(input?.role)
  )
    return Response.json({ error: 'Enter a valid name, email, and staff role.' }, { status: 400 });
  // Use the caller's session for the atomic management-only queue function.
  const token = request.headers.get('Authorization')!.slice(7);
  const { createClient } = await import('@supabase/supabase-js');
  const caller = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    { global: { headers: { Authorization: 'Bearer ' + token } }, auth: { persistSession: false } },
  );
  const result = await caller.rpc('queue_staff_invitation', {
    staff_name: name,
    staff_email: email,
    staff_role: input.role,
  });
  if (result.error) return Response.json({ error: result.error.message }, { status: 409 });
  return Response.json({ queued: true }, { status: 202 });
}

// Cancels an invitation that has not been accepted, for example one sent to a wrong
// address. If the email already went out, the account it created is removed so the
// code in that email no longer works.
export async function DELETE(request: Request) {
  const admin = serviceClient();
  if (!admin) return Response.json({ error: 'Staff invitations are unconfigured.' }, { status: 503 });
  const { actor, reason } = await explainProfile(request, admin);
  if (!actor) return Response.json({ error: reason }, { status: 403 });
  if (actor.role !== 'management')
    return Response.json({ error: 'Management access is required.' }, { status: 403 });
  const input = await request.json().catch(() => null);
  if (!uuidPattern.test(input?.id ?? ''))
    return Response.json({ error: 'Choose an invitation to cancel.' }, { status: 400 });

  const job = await admin
    .from('staff_invitations')
    .select('id,email,status')
    .eq('id', input.id)
    .eq('school_id', actor.school_id)
    .maybeSingle();
  if (!job.data) return Response.json({ error: 'This invitation no longer exists.' }, { status: 404 });
  if (job.data.status === 'processing')
    return Response.json({ error: 'This invitation is being emailed right now. Try again in a few minutes.' }, { status: 409 });

  const account = await admin
    .from('profiles')
    .select('id,setup_complete')
    .eq('school_id', actor.school_id)
    .eq('email', job.data.email)
    .maybeSingle();
  if (account.data?.setup_complete)
    return Response.json(
      { error: 'This person has already set up their account. Use Manage to suspend it instead.' },
      { status: 409 },
    );
  if (account.data) {
    const removed = await admin.auth.admin.deleteUser(account.data.id);
    if (removed.error)
      return Response.json(
        {
          error:
            'This person is already assigned to a class, trip or schedule. Remove those assignments first, or suspend them from Manage.',
        },
        { status: 409 },
      );
  }
  await admin.from('staff_invitations').delete().eq('id', job.data.id).neq('status', 'processing');
  return Response.json({ cancelled: true });
}
