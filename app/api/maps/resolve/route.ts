import { coordinatesFrom, isShortMapsLink } from '../../../../lib/maps-link';
import { explainProfile, serviceClient } from '../../../../lib/server';

// Google hosts a short link may redirect through. Nothing else is ever fetched.
const allowed = new Set(['maps.app.goo.gl', 'goo.gl', 'g.co', 'google.com', 'www.google.com', 'maps.google.com']);

// Expands a short Google Maps link (maps.app.goo.gl/...) and returns its coordinates.
export async function POST(request: Request) {
  const admin = serviceClient();
  if (!admin) return Response.json({ error: 'Link lookup is unconfigured.' }, { status: 503 });
  const { actor, reason } = await explainProfile(request, admin);
  if (!actor) return Response.json({ error: reason }, { status: 403 });
  if (actor.role !== 'management')
    return Response.json({ error: 'Management access is required.' }, { status: 403 });
  const input = await request.json().catch(() => null);
  const link = typeof input?.url === 'string' ? input.url.trim() : '';
  if (!isShortMapsLink(link) || link.length > 500)
    return Response.json({ error: 'Paste a Google Maps share link.' }, { status: 400 });

  let next = link;
  for (let hop = 0; hop < 5; hop++) {
    const found = coordinatesFrom(next);
    if (found) return Response.json(found);
    const url = new URL(next);
    if (url.protocol !== 'https:' || !allowed.has(url.hostname)) break;
    const response = await fetch(url, {
      redirect: 'manual',
      signal: AbortSignal.timeout(6000),
      headers: { 'User-Agent': 'ClickfieldAI/1.0' },
    }).catch(() => null);
    const location = response?.headers.get('location');
    if (!location) {
      // Some links answer with the page itself; look for coordinates in it.
      const body = response && response.ok ? (await response.text()).slice(0, 200_000) : '';
      const inPage = coordinatesFrom(body.match(/https:\/\/www\.google\.com\/maps\/[^"'\s]+/)?.[0] ?? '');
      if (inPage) return Response.json(inPage);
      break;
    }
    next = new URL(location, url).toString();
  }
  return Response.json(
    { error: 'No location found in that link. Open it in Google Maps, drop a pin, and share the pin instead.' },
    { status: 422 },
  );
}
