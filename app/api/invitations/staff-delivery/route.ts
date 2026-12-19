import { appOrigin, serviceClient, sharedSecret, uuidPattern } from '../../../../lib/server';

export async function POST(request: Request) {
  const admin = serviceClient();
  const school = process.env.INVITATION_SCHOOL_ID;
  const origin = appOrigin();
  if (!admin || !school || !uuidPattern.test(school) || !origin)
    return Response.json({ error: 'Invitation delivery is unconfigured.' }, { status: 503 });
  if (!sharedSecret(request, process.env.INVITATION_IMPORT_SECRET))
    return Response.json({ error: 'Unauthorized.' }, { status: 401 });
  const input = await request.json().catch(() => null);
  if (input?.action === 'sent' || input?.action === 'failed') {
    if (!uuidPattern.test(input.id) || !uuidPattern.test(input.claimId))
      return Response.json({ error: 'Invalid acknowledgement.' }, { status: 400 });
    const saved = await admin
      .from('staff_invitations')
      .update({
        status: input.action === 'sent' ? 'sent' : 'needs_review',
        updated_at: new Date().toISOString(),
      })
      .eq('school_id', school)
      .eq('id', input.id)
      .eq('claim_id', input.claimId)
      .eq('status', 'processing')
      .select('id')
      .maybeSingle();
    return saved.data && !saved.error
      ? Response.json({ saved: true })
      : Response.json({ error: 'Delivery status needs review.' }, { status: 409 });
  }
  if (input?.action !== 'next') return Response.json({ error: 'Invalid action.' }, { status: 400 });
  const claim = await admin.rpc('claim_staff_invitation', { target_school: school });
  if (claim.error) return Response.json({ error: 'The queue could not be read.' }, { status: 500 });
  const job = claim.data?.[0];
  if (!job) return Response.json({ action: 'empty' });
  try {
    const actor = await admin
      .from('profiles')
      .select('role,disabled_at,setup_complete')
      .eq('id', job.requested_by)
      .eq('school_id', school)
      .single();
    if (
      actor.error ||
      actor.data.role !== 'management' ||
      actor.data.disabled_at ||
      !actor.data.setup_complete
    )
      throw new Error('Requester unavailable');
    const existing = await admin
      .from('profiles')
      .select('id,role,setup_complete,disabled_at')
      .eq('school_id', school)
      .eq('email', job.email)
      .maybeSingle();
    if (
      existing.error ||
      (existing.data &&
        (existing.data.role !== job.role || existing.data.setup_complete || existing.data.disabled_at))
    )
      throw new Error('Account requires review');
    const generated = await admin.auth.admin.generateLink({
      type: existing.data ? 'magiclink' : 'invite',
      email: job.email,
      options: { redirectTo: origin },
    });
    if (generated.error || !generated.data.user || !generated.data.properties.email_otp)
      throw new Error('Generation failed');
    if (!existing.data) {
      const saved = await admin
        .from('profiles')
        .insert({
          id: generated.data.user.id,
          school_id: school,
          email: job.email,
          name: job.name,
          role: job.role,
        });
      if (saved.error) throw new Error('Profile failed');
    }
    return Response.json(
      {
        action: 'send',
        id: job.id,
        claimId: job.claim_id,
        email: job.email,
        activationCode: generated.data.properties.email_otp,
        portal: origin,
      },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  } catch {
    await admin
      .from('staff_invitations')
      .update({ status: 'needs_review', updated_at: new Date().toISOString() })
      .eq('id', job.id)
      .eq('claim_id', job.claim_id);
    return Response.json({ action: 'review' });
  }
}
