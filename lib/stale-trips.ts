import type { SupabaseClient } from '@supabase/supabase-js';

// Trips nobody completed (a driver forgot to tap Complete trip, or a demo run was stopped
// halfway) would stay "on the road" forever: the bus keeps showing on Live fleet and its route
// stays locked for editing. Once the school day they ran on is over, in the school's own time
// zone, they are marked completed and their map position removed. Student statuses are left as
// last recorded, so the trip history still shows who was never marked dropped off.
export async function closeStaleTrips(admin: SupabaseClient) {
  const schools = await admin.from('schools').select('id,time_zone');
  if (schools.error) throw schools.error;
  let closed = 0;
  for (const school of schools.data ?? []) {
    let today: string;
    try {
      today = new Intl.DateTimeFormat('en-CA', { timeZone: school.time_zone }).format(new Date());
    } catch {
      continue;
    }
    const stale = await admin
      .from('trips')
      .update({ status: 'completed', eta_minutes: null })
      .eq('school_id', school.id)
      .eq('status', 'running')
      .lt('service_date', today)
      .select('id');
    if (stale.error) throw stale.error;
    const ids = (stale.data ?? []).map((trip) => trip.id);
    if (ids.length) await admin.from('trip_positions').delete().in('trip_id', ids);
    closed += ids.length;
  }
  return closed;
}
