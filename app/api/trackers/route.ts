import { createHash, randomBytes } from 'node:crypto';
import { appOrigin, requestProfile, serviceClient, uuidPattern } from '../../../lib/server';

// Issues (or reissues) a background tracker device identifier for a vehicle. The identifier is
// returned once; only its SHA-256 hash is stored. Reissuing disconnects the previous device.
export async function POST(request: Request) {
  const admin = serviceClient();
  if (!admin) return Response.json({ error: 'Tracking is unconfigured.' }, { status: 503 });
  const profile = await requestProfile(request, admin);
  if (profile?.role !== 'management')
    return Response.json({ error: 'Management access is required.' }, { status: 403 });
  const input = await request.json().catch(() => null);
  if (!uuidPattern.test(input?.vehicleId ?? ''))
    return Response.json({ error: 'Select a vehicle.' }, { status: 400 });
  const vehicle = await admin
    .from('vehicles')
    .select('id')
    .eq('id', input.vehicleId)
    .eq('school_id', profile.school_id)
    .maybeSingle();
  if (!vehicle.data) return Response.json({ error: 'Select a vehicle from your school.' }, { status: 404 });
  if (input.action === 'remove') {
    const removed = await admin.from('vehicle_trackers').delete().eq('vehicle_id', vehicle.data.id);
    return removed.error
      ? Response.json({ error: 'The tracker could not be removed.' }, { status: 500 })
      : Response.json({ removed: true });
  }
  const deviceId = 'sl-' + randomBytes(24).toString('hex');
  const saved = await admin.from('vehicle_trackers').upsert({
    vehicle_id: vehicle.data.id,
    school_id: profile.school_id,
    token_hash: createHash('sha256').update(deviceId).digest('hex'),
    created_at: new Date().toISOString(),
    last_seen_at: null,
  });
  if (saved.error) return Response.json({ error: 'The tracker could not be saved.' }, { status: 500 });
  const origin = appOrigin() ?? new URL(request.url).origin;
  return Response.json(
    { deviceId, serverUrl: `${origin}/api/gps/tracker` },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
