import { after } from 'next/server';
import { refreshTripEta } from '../../../lib/routing';
import { serviceClient, sharedSecret, uuidPattern } from '../../../lib/server';

export async function POST(request: Request) {
  const admin = serviceClient();
  if (!admin) return Response.json({ error: 'GPS gateway is unconfigured.' }, { status: 503 });
  if (!sharedSecret(request, process.env.GPS_INGEST_SECRET))
    return Response.json({ error: 'Unauthorized.' }, { status: 401 });
  const input = await request.json().catch(() => null);
  if (
    !input ||
    !uuidPattern.test(input.tripId) ||
    !uuidPattern.test(input.vehicleId) ||
    typeof input.lat !== 'number' ||
    !Number.isFinite(input.lat) ||
    Math.abs(input.lat) > 85 ||
    typeof input.lng !== 'number' ||
    !Number.isFinite(input.lng) ||
    Math.abs(input.lng) > 180 ||
    typeof input.recordedAt !== 'string' ||
    !Number.isFinite(Date.parse(input.recordedAt)) ||
    (input.etaMinutes !== undefined &&
      (!Number.isInteger(input.etaMinutes) ||
        input.etaMinutes < 0 ||
        input.etaMinutes > 240 ||
        !uuidPattern.test(input.nextStopId)))
  ) {
    return Response.json({ error: 'Invalid GPS record.' }, { status: 400 });
  }
  const result = await admin.rpc('save_gps', {
    target_trip: input.tripId,
    source_vehicle: input.vehicleId,
    latitude: input.lat,
    longitude: input.lng,
    captured_at: input.recordedAt,
    reported_stop: input.etaMinutes === undefined ? null : input.nextStopId,
    reported_eta: input.etaMinutes ?? null,
  });
  if (result.error) return Response.json({ error: 'The position could not be saved.' }, { status: 500 });
  // A gateway-supplied ETA is kept; otherwise the routing integration computes one.
  if (result.data === true && input.etaMinutes === undefined) after(() => refreshTripEta(admin, input.tripId));
  return Response.json({ accepted: result.data === true });
}
