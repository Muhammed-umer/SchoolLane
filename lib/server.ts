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

type Actor = { id: string; school_id: string; role: string; setup_complete: boolean; disabled_at: string | null };

// Like requestProfile, but also says which check failed so a 403 can be diagnosed.
// The reasons never contain keys or tokens.
export async function explainProfile(
  request: Request,
  admin: NonNullable<ReturnType<typeof serviceClient>>,
): Promise<{ actor: Actor | null; reason: string }> {
  const header = request.headers.get('Authorization');
  if (!header?.startsWith('Bearer ') || header.length < 20)
    return { actor: null, reason: 'No sign-in token reached the server. Sign out and sign in again.' };
  const { data, error } = await admin.auth.getUser(header.slice(7));
  if (!data.user && error?.name === 'AuthSessionMissingError')
    return {
      actor: null,
      reason:
        'Your sign-in has ended (for example, you signed out on another device). Sign out here and sign in again.',
    };
  if (!data.user)
    return {
      actor: null,
      reason: `The server could not verify your sign-in (${error?.message ?? 'unknown'}). Check that NEXT_PUBLIC_SUPABASE_URL on the server is the same project you sign in to.`,
    };
  const record = await admin
    .from('profiles')
    .select('id,school_id,role,setup_complete,disabled_at')
    .eq('id', data.user.id)
    .maybeSingle();
  if (record.error)
    return {
      actor: null,
      reason: `The server could not read profiles (${record.error.message}). Check SUPABASE_SERVICE_ROLE_KEY on the server.`,
    };
  if (!record.data)
    return {
      actor: null,
      reason:
        'The server found no profile for your account. Either SUPABASE_SERVICE_ROLE_KEY on the server is not the secret (service role) key, or no profiles row has your Auth user id.',
    };
  if (!record.data.setup_complete) return { actor: null, reason: 'Your account setup is not complete.' };
  if (record.data.disabled_at) return { actor: null, reason: 'Your account is disabled.' };
  return { actor: record.data as Actor, reason: '' };
}

export async function requestProfile(
  request: Request,
  admin: NonNullable<ReturnType<typeof serviceClient>>,
) {
  return (await explainProfile(request, admin)).actor;
}

export const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export { emailPattern } from './validation';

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
