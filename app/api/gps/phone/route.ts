import { after } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { refreshTripEta } from '../../../../lib/routing';
import { serviceClient, uuidPattern } from '../../../../lib/server';

// Phone GPS from the assigned driver or attendant. The position is saved with the user's own
// session so database role checks apply, then the server refreshes the trip ETA.
export async function POST(request: Request) {
  const admin = serviceClient();
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.trim();
  const header = request.headers.get('Authorization');
  if (!admin || !url || !key) return Response.json({ error: 'GPS sharing is unconfigured.' }, { status: 503 });
  if (!header?.startsWith('Bearer ')) return Response.json({ error: 'Sign in again.' }, { status: 401 });
  const input = await request.json().catch(() => null);
  if (
    !input ||
    !uuidPattern.test(input.tripId) ||
    !uuidPattern.test(input.vehicleId) ||
    typeof input.lat !== 'number' ||
    typeof input.lng !== 'number' ||
    !Number.isFinite(input.lat) ||
    !Number.isFinite(input.lng) ||
    typeof input.recordedAt !== 'string' ||
    !Number.isFinite(Date.parse(input.recordedAt))
  )
    return Response.json({ error: 'Invalid GPS record.' }, { status: 400 });
  const user = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: header } },
  });
  const result = await user.rpc('save_staff_gps', {
    target_trip: input.tripId,
    source_vehicle: input.vehicleId,
    latitude: input.lat,
    longitude: input.lng,
    captured_at: input.recordedAt,
  });
  if (result.error?.code === 'P0001')
    return Response.json({ error: 'assignment_changed' }, { status: 409 });
  if (result.error) return Response.json({ error: 'The position could not be saved.' }, { status: 500 });
  if (result.data === true) after(() => refreshTripEta(admin, input.tripId));
  return Response.json({ accepted: result.data === true });
}
