import { createClient } from '@supabase/supabase-js';
/** Dedicated linked-user bearer under existing RLS; never admin or cookie auth. */
export async function getLinkedUser(
  config: { url: string; anonKey: string; fetchImpl?: typeof fetch },
  accessToken: string
) {
  const client = createClient(config.url, config.anonKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
    global: {
      fetch: config.fetchImpl,
      headers: { Authorization: `Bearer ${accessToken}` },
    },
  });
  const { data, error } = await client.auth.getUser();
  if (error || !data.user) throw new Error('Reconnect Baci to continue.');
  return { actorUserId: data.user.id, client, user: data.user };
}
