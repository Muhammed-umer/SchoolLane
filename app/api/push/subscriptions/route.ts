import { requestProfile, serviceClient } from '../../../../lib/server';

function trustedEndpoint(raw: unknown) {
  if (typeof raw !== 'string' || raw.length > 2048) return false;
  try {
    const url = new URL(raw);
    if (url.protocol !== 'https:' || url.port || url.username || url.password || url.hash) return false;
    return (
      ['fcm.googleapis.com', 'updates.push.services.mozilla.com'].includes(url.hostname) ||
      url.hostname === 'web.push.apple.com' ||
      url.hostname.endsWith('.push.apple.com') ||
      url.hostname.endsWith('.notify.windows.com')
    );
  } catch {
    return false;
  }
}

export async function POST(request: Request) {
  const admin = serviceClient();
  if (!admin) return Response.json({ error: 'Push is unconfigured.' }, { status: 503 });
  const user = await requestProfile(request, admin);
  if (!user) return Response.json({ error: 'Unauthorized.' }, { status: 401 });
  const subscription = await request.json().catch(() => null);
  if (
    !subscription ||
    !trustedEndpoint(subscription.endpoint) ||
    typeof subscription.keys?.auth !== 'string' ||
    !/^[\w-]{22}$/.test(subscription.keys.auth) ||
    typeof subscription.keys?.p256dh !== 'string' ||
    !/^[\w-]{87}$/.test(subscription.keys.p256dh)
  ) {
    return Response.json({ error: 'Invalid subscription.' }, { status: 400 });
  }
  const { error } = await admin.rpc('register_push_subscription', {
    target_user: user.id,
    target_endpoint: subscription.endpoint,
    target_subscription: { endpoint: subscription.endpoint, keys: subscription.keys },
  });
  return error
    ? Response.json({ error: 'Could not register this device.' }, { status: 500 })
    : new Response(null, { status: 204 });
}

export async function DELETE(request: Request) {
  const admin = serviceClient();
  if (!admin) return Response.json({ error: 'Push is unconfigured.' }, { status: 503 });
  const user = await requestProfile(request, admin);
  if (!user) return Response.json({ error: 'Unauthorized.' }, { status: 401 });
  const input = await request.json().catch(() => null);
  if (!trustedEndpoint(input?.endpoint))
    return Response.json({ error: 'Invalid endpoint.' }, { status: 400 });
  const { error } = await admin
    .from('push_subscriptions')
    .delete()
    .eq('user_id', user.id)
    .eq('endpoint', input.endpoint);
  return error
    ? Response.json({ error: 'Could not remove this device.' }, { status: 500 })
    : new Response(null, { status: 204 });
}
