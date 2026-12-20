import { after } from 'next/server';
import { demoDomains } from '../../../../lib/demo';
import { refreshTripEta } from '../../../../lib/routing';
import { explainProfile, serviceClient, uuidPattern } from '../../../../lib/server';

// Demo simulator for management. Only demo buses can be simulated: buses whose driver or
// attender is a demo account (scripts/demo.mjs). Real buses never get simulated positions.

type Admin = NonNullable<ReturnType<typeof serviceClient>>;

async function manager(request: Request) {
  const admin = serviceClient();
  if (!admin) return { error: Response.json({ error: 'The server is not configured.' }, { status: 503 }) };
  const { actor, reason } = await explainProfile(request, admin);
  if (!actor) return { error: Response.json({ error: reason }, { status: 403 }) };
  if (actor.role !== 'management')
    return { error: Response.json({ error: 'Only management can run the simulator.' }, { status: 403 }) };
  return { admin, actor };
}

async function demoCrew(admin: Admin, schoolId: string) {
  const crew = await admin
    .from('profiles')
    .select('id')
    .eq('school_id', schoolId)
    .in('role', ['driver', 'attendant'])
    .or(demoDomains.map((domain) => `email.like.*@${domain}`).join(','));
  return new Set((crew.data ?? []).map((row) => row.id as string));
}

// The demo buses of this school.
export async function GET(request: Request) {
  const access = await manager(request);
  if (access.error) return access.error;
  const { admin, actor } = access;
  const crew = await demoCrew(admin, actor.school_id);
  const plans = await admin
    .from('trip_schedules')
    .select('vehicle_id,driver_id,attendant_id')
    .eq('school_id', actor.school_id)
    .eq('active', true);
  const vehicleIds = [
    ...new Set(
      (plans.data ?? [])
        .filter((plan) => crew.has(plan.driver_id) || crew.has(plan.attendant_id))
        .map((plan) => plan.vehicle_id as string),
    ),
  ];
  return Response.json({ vehicleIds });
}

export async function POST(request: Request) {
  const access = await manager(request);
  if (access.error) return access.error;
  const { admin, actor } = access;

  const input = await request.json().catch(() => null);
  const eta = input?.etaMinutes;
  if (
    !input ||
    !uuidPattern.test(input.tripId) ||
    typeof input.lat !== 'number' ||
    typeof input.lng !== 'number' ||
    !Number.isFinite(input.lat) ||
    !Number.isFinite(input.lng) ||
    Math.abs(input.lat) > 85 ||
    Math.abs(input.lng) > 180 ||
    (eta !== undefined && (!Number.isInteger(eta) || eta < 0 || eta > 240 || !uuidPattern.test(input.nextStopId)))
  )
    return Response.json({ error: 'Invalid position.' }, { status: 400 });

  const trip = await admin
    .from('trips')
    .select('id,school_id,vehicle_id,driver_id,attendant_id,status')
    .eq('id', input.tripId)
    .maybeSingle();
  if (!trip.data || trip.data.school_id !== actor.school_id)
    return Response.json({ error: 'Trip not found.' }, { status: 404 });
  const run = trip.data;
  const crew = await demoCrew(admin, actor.school_id);
  if (!crew.has(run.driver_id) && !crew.has(run.attendant_id))
    return Response.json({ error: 'Only demo buses can be simulated.' }, { status: 403 });
  if (run.status !== 'running') return Response.json({ accepted: false });

  const result = await admin.rpc('save_gps', {
    target_trip: run.id,
    source_vehicle: run.vehicle_id,
    latitude: input.lat,
    longitude: input.lng,
    captured_at: new Date().toISOString(),
    reported_stop: eta === undefined ? null : input.nextStopId,
    reported_eta: eta ?? null,
  });
  if (result.error) return Response.json({ error: 'The position could not be saved.' }, { status: 500 });
  if (result.data === true && eta === undefined) after(() => refreshTripEta(admin, run.id));
  return Response.json({ accepted: result.data === true });
}
