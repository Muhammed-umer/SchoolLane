import { createClient, type SupabaseClient } from '@supabase/supabase-js';

const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.trim();
let client: SupabaseClient | null = null;
let setupError = '';

if (!url || !key) {
  setupError =
    'Set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, then restart or rebuild.';
} else {
  try {
    client = createClient(url, key);
  } catch {
    setupError = 'Check the configured Supabase URL and publishable key, then restart or rebuild.';
  }
}

export const supabase = client;
export const configurationError = setupError;

export async function getSnapshot() {
  if (!supabase) throw new Error('Supabase is unavailable.');
  const result = await supabase.rpc('dashboard_snapshot');
  if (result.error) throw result.error;
  return result.data;
}
