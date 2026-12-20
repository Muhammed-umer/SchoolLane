import { sendNotification, type PushSubscription } from 'web-push';
import { serviceClient, sharedSecret } from '../../../../lib/server';
import { closeStaleTrips } from '../../../../lib/stale-trips';

type Delivery = {
  notification_id: string;
  endpoint: string;
  subscription: PushSubscription;
  kind: 'chat' | 'trip' | 'rider';
  created_at: string;
  lease_id: string;
  attempts: number;
};

export async function POST(request: Request) {
  const admin = serviceClient();
  const publicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
  const privateKey = process.env.VAPID_PRIVATE_KEY;
  const subject = process.env.VAPID_SUBJECT;
  if (!admin || !publicKey || !privateKey || !subject)
    return Response.json({ error: 'Push delivery is unconfigured.' }, { status: 503 });
  if (!sharedSecret(request, process.env.NOTIFICATION_WORKER_SECRET))
    return Response.json({ error: 'Unauthorized.' }, { status: 401 });
  // This job runs every minute, so forgotten trips also end soon after midnight here.
  await closeStaleTrips(admin).catch(() => undefined);
  const claim = await admin.rpc('claim_push_deliveries', { batch_size: 30 });
  if (claim.error) return Response.json({ error: 'Could not claim notifications.' }, { status: 500 });
  const outcomes = new Map<string, string>();
  async function deliver(delivery: Delivery) {
    const maximumAge = delivery.kind === 'chat' ? 3600 : 900;
    const ttl = maximumAge - Math.floor((Date.now() - Date.parse(delivery.created_at)) / 1000);
    let outcome = 'expired';
    let retry = false;
    if (ttl > 0) {
      try {
        await sendNotification(
          delivery.subscription,
          JSON.stringify({
            id: delivery.notification_id,
            title: 'ClickfieldAI',
            body:
              delivery.kind === 'chat'
                ? 'You have a new group message.'
                : 'You have a school transport update.',
            path: delivery.kind === 'chat' ? '/?view=messages' : '/?view=notifications',
          }),
          {
            TTL: ttl,
            timeout: 6000,
            vapidDetails: { subject: subject!, publicKey: publicKey!, privateKey: privateKey! },
          },
        );
        outcome = 'sent';
      } catch (failure) {
        const status =
          typeof failure === 'object' && failure && 'statusCode' in failure
            ? Number(failure.statusCode)
            : 0;
        if (status === 404 || status === 410) {
          await admin!
            .from('push_subscriptions')
            .delete()
            .eq('endpoint', delivery.endpoint)
            .eq('subscription', JSON.stringify(delivery.subscription));
          outcome = 'removed';
        } else {
          retry = delivery.attempts < 6 && (status === 0 || status === 429 || status >= 500);
          outcome = retry ? 'retry' : 'failed';
        }
      }
    }
    const next = retry
      ? {
          available_at: new Date(
            Date.now() + Math.min(15 * 60, 15 * 2 ** delivery.attempts) * 1000,
          ).toISOString(),
          lease_until: null,
          lease_id: null,
        }
      : { finished_at: new Date().toISOString(), lease_until: null, lease_id: null };
    const saved = await admin!
      .from('push_deliveries')
      .update(next)
      .eq('notification_id', delivery.notification_id)
      .eq('endpoint', delivery.endpoint)
      .eq('lease_id', delivery.lease_id);
    outcomes.set(delivery.notification_id + delivery.endpoint, saved.error ? 'unconfirmed' : outcome);
  }
  const deliveries = claim.data as Delivery[];
  for (let i = 0; i < deliveries.length; i += 6)
    await Promise.all(deliveries.slice(i, i + 6).map(deliver));
  const counts: Record<string, number> = {};
  for (const outcome of outcomes.values()) counts[outcome] = (counts[outcome] ?? 0) + 1;
  return Response.json(counts);
}
