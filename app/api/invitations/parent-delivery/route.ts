import { appOrigin, serviceClient, sharedSecret, uuidPattern } from '../../../../lib/server';

// Called by Apps Script processParentInvites: claims a queued parent invitation, creates or
// renews the account, links the waiting children, and returns the one-time code to email.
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
    const now = new Date().toISOString();
    const saved = await admin
      .from('parent_invitations')
      .update(input.action === 'sent' ? { status: 'sent', sent_at: now, updated_at: now } : { status: 'needs_review', updated_at: now })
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

  const claim = await admin.rpc('claim_parent_invitation', { target_school: school });
  if (claim.error) return Response.json({ error: 'The queue could not be read.' }, { status: 500 });
  const job = claim.data?.[0];
  if (!job) return Response.json({ action: 'empty' });
  const review = async () => {
    await admin
      .from('parent_invitations')
      .update({ status: 'needs_review', updated_at: new Date().toISOString() })
      .eq('id', job.id)
      .eq('claim_id', job.claim_id);
    return Response.json({ action: 'review' });
  };
  try {
    const existing = await admin
      .from('profiles')
      .select('id,role,setup_complete,disabled_at')
      .eq('school_id', school)
      .eq('email', job.email)
      .maybeSingle();
    if (existing.error || (existing.data && (existing.data.role !== 'parent' || existing.data.disabled_at)))
      return await review();

    let guardianId = existing.data?.id as string | undefined;
    let activationCode: string | undefined;
    if (!existing.data?.setup_complete) {
      const generated = await admin.auth.admin.generateLink({
        type: existing.data ? 'magiclink' : 'invite',
        email: job.email,
        options: { redirectTo: origin },
      });
      if (generated.error || !generated.data.user || !generated.data.properties.email_otp) return await review();
      activationCode = generated.data.properties.email_otp;
      if (!guardianId) {
        guardianId = generated.data.user.id;
        const created = await admin.from('profiles').insert({
          id: guardianId,
          school_id: school,
          email: job.email,
          name: job.parent_name || 'Parent or guardian',
          role: 'parent',
        });
        if (created.error) return await review();
      }
    }

    const waiting = await admin
      .from('parent_invitation_students')
      .select('student_id')
      .eq('invitation_id', job.id);
    if (waiting.error) return await review();
    if (waiting.data.length) {
      const linked = await admin.from('guardians').upsert(
        waiting.data.map((item) => ({ school_id: school, student_id: item.student_id, guardian_id: guardianId })),
        { onConflict: 'student_id,guardian_id', ignoreDuplicates: true },
      );
      if (linked.error) return await review();
      await admin.from('parent_invitation_students').delete().eq('invitation_id', job.id);
    }

    if (!activationCode) {
      // Already active: the children are linked and no code is needed.
      await admin
        .from('parent_invitations')
        .update({ status: 'sent', sent_at: new Date().toISOString(), updated_at: new Date().toISOString() })
        .eq('id', job.id)
        .eq('claim_id', job.claim_id);
      return Response.json({ action: 'linked' });
    }

    const children = await admin
      .from('guardians')
      .select('students(name,classes(name))')
      .eq('guardian_id', guardianId!);
    const names = (children.data ?? [])
      .map((item) => {
        const student = item.students as unknown as { name: string; classes: { name: string } | null } | null;
        return student ? `${student.name}${student.classes ? ` (${student.classes.name})` : ''}` : '';
      })
      .filter(Boolean);
    return Response.json(
      {
        action: 'send',
        id: job.id,
        claimId: job.claim_id,
        email: job.email,
        activationCode,
        portal: origin,
        children: names,
      },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  } catch {
    return await review();
  }
}
