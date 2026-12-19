import { routePath, routingConfigured } from '../../../../lib/routing';
import { requestProfile, serviceClient, uuidPattern } from '../../../../lib/server';

// Computes and stores road-following geometry for a route's ordered stops.
export async function POST(request: Request) {
  const admin = serviceClient();
  if (!admin) return Response.json({ error: 'Routing is unconfigured.' }, { status: 503 });
  const profile = await requestProfile(request, admin);
  if (profile?.role !== 'management')
    return Response.json({ error: 'Management access is required.' }, { status: 403 });
  if (!routingConfigured())
    return Response.json(
      { error: 'Set ROUTING_PROVIDER (and ROUTING_API_KEY) to draw road-following routes.' },
      { status: 503 },
    );
  const input = await request.json().catch(() => null);
  if (!uuidPattern.test(input?.routeId ?? ''))
    return Response.json({ error: 'Select a route.' }, { status: 400 });
  const stops = await admin
    .from('route_stops')
    .select('lat,lng')
    .eq('route_id', input.routeId)
    .eq('school_id', profile.school_id)
    .order('sequence');
  if (stops.error || (stops.data?.length ?? 0) < 2)
    return Response.json({ error: 'Add at least two stops to this route first.' }, { status: 400 });
  let path;
  try {
    path = await routePath(stops.data);
  } catch {
    return Response.json({ error: 'The routing provider could not build this route.' }, { status: 502 });
  }
  if (!path) return Response.json({ error: 'No road route was found between these stops.' }, { status: 422 });
  const saved = await admin.rpc('save_route_path', { target_route: input.routeId, route_path: path });
  if (saved.error || !saved.data)
    return Response.json({ error: 'The route could not be saved.' }, { status: 500 });
  return Response.json({ points: path.length });
}
