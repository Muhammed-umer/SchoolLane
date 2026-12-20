import { requestProfile, serviceClient, uuidPattern } from '../../../../lib/server';

// Class view: the class teacher and every student's parents (name, email, status), plus for
// management the parent accounts that are not linked to any child yet. Management can open
// any class in the school; a teacher only their own classes.
export async function POST(request: Request) {
  const admin = serviceClient();
  if (!admin) return reply('The class view is unconfigured.', 503);
  const actor = await requestProfile(request, admin);
  if (!actor || !['management', 'teacher'].includes(actor.role))
    return reply('Teacher or management access is required.', 403);
  const input = await request.json().catch(() => null);
  if (!uuidPattern.test(input?.classId ?? '')) return reply('Choose a class.', 400);

  const found = await admin
    .from('classes')
    .select('id,teacher_id')
    .eq('id', input.classId)
    .eq('school_id', actor.school_id)
    .maybeSingle();
  if (!found.data) return reply('This class no longer exists.', 404);
  if (actor.role === 'teacher' && found.data.teacher_id !== actor.id)
    return reply('You can open only your own classes.', 403);

  const students = await admin.from('students').select('id').eq('class_id', input.classId);
  if (students.error) return reply('The class could not be read.', 500);
  const studentIds = students.data.map((item) => item.id);

  const [teacher, links, waiting] = await Promise.all([
    found.data.teacher_id
      ? admin.from('profiles').select('name,email').eq('id', found.data.teacher_id).maybeSingle()
      : Promise.resolve({ data: null, error: null }),
    studentIds.length
      ? admin.from('guardians').select('student_id,guardian_id').in('student_id', studentIds)
      : Promise.resolve({ data: [], error: null }),
    studentIds.length
      ? admin.from('parent_invitation_students').select('student_id,invitation_id').in('student_id', studentIds)
      : Promise.resolve({ data: [], error: null }),
  ]);
  if (links.error || waiting.error) return reply('Parents could not be read.', 500);

  const guardianIds = [...new Set((links.data ?? []).map((item) => item.guardian_id))];
  const invitationIds = [...new Set((waiting.data ?? []).map((item) => item.invitation_id))];
  const [accounts, invitations] = await Promise.all([
    guardianIds.length
      ? admin.from('profiles').select('id,name,email,setup_complete,disabled_at').in('id', guardianIds)
      : Promise.resolve({ data: [], error: null }),
    invitationIds.length
      ? admin.from('parent_invitations').select('id,email,parent_name,status').in('id', invitationIds)
      : Promise.resolve({ data: [], error: null }),
  ]);
  if (accounts.error || invitations.error) return reply('Parents could not be read.', 500);

  const parents = [
    ...(links.data ?? []).flatMap((link) => {
      const account = accounts.data?.find((item) => item.id === link.guardian_id);
      return account
        ? [
            {
              student_id: link.student_id,
              name: account.name,
              email: account.email,
              state: account.disabled_at ? 'suspended' : account.setup_complete ? 'active' : 'invited',
            },
          ]
        : [];
    }),
    // Invited parents whose account is created only when the email goes out.
    ...(waiting.data ?? []).flatMap((link) => {
      const invitation = invitations.data?.find((item) => item.id === link.invitation_id);
      return invitation
        ? [{ student_id: link.student_id, name: invitation.parent_name ?? '', email: invitation.email, state: invitation.status }]
        : [];
    }),
  ];

  let unlinked: { id: string; name: string; email: string; setup_complete: boolean }[] = [];
  if (actor.role === 'management') {
    const all = await admin
      .from('profiles')
      .select('id,name,email,setup_complete')
      .eq('school_id', actor.school_id)
      .eq('role', 'parent')
      .is('disabled_at', null);
    if (!all.error) {
      // Checked in chunks so a large school never hits the API's row limit.
      const linked = new Set<string>();
      let complete = true;
      for (let start = 0; start < all.data.length; start += 200) {
        const chunk = all.data.slice(start, start + 200).map((item) => item.id);
        const found = await admin.from('guardians').select('guardian_id').in('guardian_id', chunk);
        if (found.error) complete = false;
        else found.data.forEach((item) => linked.add(item.guardian_id));
      }
      if (complete) unlinked = all.data.filter((item) => !linked.has(item.id));
    }
  }

  return Response.json({ teacher: teacher.data ?? null, parents, unlinked });
}

function reply(error: string, status: number) {
  return Response.json({ error }, { status });
}
