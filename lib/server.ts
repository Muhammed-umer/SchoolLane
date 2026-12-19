import { timingSafeEqual } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';

export function serviceClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const secret = process.env.SUPABASE_SERVICE_ROLE_KEY;
  return url && secret
    ? createClient(url, secret, { auth: { persistSession: false, autoRefreshToken: false } })
    : null;
}

export function sharedSecret(request: Request, expected: string | undefined) {
  if (!expected || expected.length < 24) return false;
  const actual = request.headers.get('Authorization') ?? '';
  const required = Buffer.from(`Bearer ${expected}`);
  const offered = Buffer.from(actual);
  return required.length === offered.length && timingSafeEqual(required, offered);
}

export async function requestProfile(
  request: Request,
  admin: NonNullable<ReturnType<typeof serviceClient>>,
) {
  const header = request.headers.get('Authorization');
  if (!header?.startsWith('Bearer ')) return null;
  const { data } = await admin.auth.getUser(header.slice(7));
  if (!data.user) return null;
  const record = await admin
    .from('profiles')
    .select('id,school_id,role,setup_complete,disabled_at')
    .eq('id', data.user.id)
    .maybeSingle();
  return record.data?.setup_complete && !record.data.disabled_at ? record.data : null;
}

export const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function appOrigin() {
  try {
    const url = new URL(process.env.APP_ORIGIN ?? '');
    return url.protocol === 'https:' || (url.protocol === 'http:' && url.hostname === 'localhost')
      ? url.origin
      : null;
  } catch {
    return null;
  }
}
