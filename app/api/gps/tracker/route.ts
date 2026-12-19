import { createHash } from 'node:crypto';
import { after } from 'next/server';
import { refreshTripEta } from '../../../../lib/routing';
import { serviceClient } from '../../../../lib/server';

// Background tracker endpoint compatible with Traccar Client (OsmAnd query parameters or the
// JSON location body). The device identifier is a per-vehicle secret issued by Management.
type Reading = { id: string; lat: number; lng: number; at: Date };

function fromQuery(params: URLSearchParams): Reading | null {
  const id = params.get('id') ?? params.get('deviceid');
  const lat = Number(params.get('lat'));
  const lng = Number(params.get('lon') ?? params.get('lng'));
  const raw = params.get('timestamp');
  if (!id || !params.get('lat') || !Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  const numeric = Number(raw);
  const at = !raw
    ? new Date()
    : Number.isFinite(numeric)
      ? new Date(numeric > 1e12 ? numeric : numeric * 1000)
      : new Date(raw);
  return Number.isFinite(at.getTime()) ? { id, lat, lng, at } : null;
}

function fromJson(body: unknown): Reading | null {
  if (!body || typeof body !== 'object') return null;
  const record = body as {
    device_id?: unknown;
    location?: { timestamp?: unknown; coords?: { latitude?: unknown; longitude?: unknown } };
  };
  const coords = record.location?.coords;
  const at = new Date(String(record.location?.timestamp ?? ''));
  if (
    typeof record.device_id !== 'string' ||
    typeof coords?.latitude !== 'number' ||
    typeof coords?.longitude !== 'number' ||
    !Number.isFinite(at.getTime())
  )
    return null;
  return { id: record.device_id, lat: coords.latitude, lng: coords.longitude, at };
}

async function handle(request: Request) {
  const admin = serviceClient();
  if (!admin) return Response.json({ error: 'Tracking is unconfigured.' }, { status: 503 });
  const url = new URL(request.url);
  let reading = fromQuery(url.searchParams);
  if (!reading && request.method === 'POST') {
    const text = await request.text().catch(() => '');
    const type = request.headers.get('Content-Type') ?? '';
    if (type.includes('json')) {
      try {
        reading = fromJson(JSON.parse(text));
      } catch {
        reading = null;
      }
    } else reading = fromQuery(new URLSearchParams(text));
  }
  if (!reading || reading.id.length < 24 || reading.id.length > 128)
    return Response.json({ error: 'Invalid position.' }, { status: 400 });
  const result = await admin.rpc('save_tracker_gps', {
    device_hash: createHash('sha256').update(reading.id).digest('hex'),
    latitude: reading.lat,
    longitude: reading.lng,
    captured_at: reading.at.toISOString(),
  });
  if (result.error) return Response.json({ error: 'The position could not be saved.' }, { status: 500 });
  const outcome = result.data as { known: boolean; accepted?: boolean; trip?: string };
  if (!outcome.known) return Response.json({ error: 'Unknown device.' }, { status: 404 });
  if (outcome.accepted && outcome.trip) {
    const trip = outcome.trip;
    after(() => refreshTripEta(admin, trip));
  }
  // Positions outside a running trip are acknowledged and discarded so the device does not retry them.
  return Response.json({ accepted: outcome.accepted === true });
}

export const GET = handle;
export const POST = handle;
