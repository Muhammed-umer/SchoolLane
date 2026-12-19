import { emailPattern, explainProfile, serviceClient } from '../../../../lib/server';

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
