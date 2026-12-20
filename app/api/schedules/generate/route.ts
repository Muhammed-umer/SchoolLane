import { serviceClient, sharedSecret } from '../../../../lib/server';
import { closeStaleTrips } from '../../../../lib/stale-trips';

// Called daily by a trusted scheduler: ends trips left running from earlier days, then
// creates dated trips from recurring schedules.
export async function POST(request: Request) {
  const admin = serviceClient();
  if (!admin) return Response.json({ error: 'Scheduling is unconfigured.' }, { status: 503 });
  if (!sharedSecret(request, process.env.NOTIFICATION_WORKER_SECRET))
    return Response.json({ error: 'Unauthorized.' }, { status: 401 });
  const horizon = Math.min(60, Math.max(1, Number(process.env.SCHEDULE_HORIZON_DAYS) || 14));
  const schools = await admin.from('schools').select('id');
  if (schools.error) return Response.json({ error: 'Schools could not be read.' }, { status: 500 });
  const totals = { trips: 0, skipped: 0, riders: 0, closed: 0 };
  try {
    totals.closed = await closeStaleTrips(admin);
  } catch {
    // Generating today's trips matters more; a failed clean-up is retried by the next run.
  }
  for (const school of schools.data) {
    const result = await admin.rpc('generate_school_trips', { target_school: school.id, horizon_days: horizon });
    if (result.error) return Response.json({ error: 'Trip generation failed.' }, { status: 500 });
    totals.trips += result.data.trips;
    totals.skipped += result.data.skipped;
    totals.riders += result.data.riders;
  }
  return Response.json(totals);
}
