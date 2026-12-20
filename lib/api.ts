import { supabase } from './supabase';

// POST to one of this app's API routes as the signed-in user.
export async function authorizedPost(path: string, body: unknown) {
  if (!supabase) throw new Error('Supabase is unavailable.');
  const { data: session } = await supabase.auth.getSession();
  const response = await fetch(path, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${session.session?.access_token}`,
    },
    body: JSON.stringify(body),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error ?? 'The request failed.');
  return result;
}

// The readable part of a Supabase or fetch error.
export function failureText(failure: unknown, fallback = 'Could not save.') {
  return typeof failure === 'object' && failure && 'message' in failure
    ? String(failure.message)
    : fallback;
}
