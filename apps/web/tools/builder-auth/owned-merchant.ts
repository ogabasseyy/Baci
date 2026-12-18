import { getLinkedUser } from './user-client.ts';

export async function getOwnedMerchantDetails(
  config: Parameters<typeof getLinkedUser>[0],
  accessToken: string,
  actorUserId: string,
  requiredMerchantId?: string
) {
  const { actorUserId: verified, client } = await getLinkedUser(
    config,
    accessToken
  );
  if (verified !== actorUserId) throw new Error('Reconnect Baci to continue.');
  const query = client
    .from('merchants')
    .select('id,business_name')
    .eq('user_id', actorUserId);
  if (requiredMerchantId) query.eq('id', requiredMerchantId);
  const { data, error } = await query.limit(2);
  if (error || data.length > 1)
    throw new Error('Unable to resolve Baci ownership.');
  return data[0] as { id: string; business_name: string | null } | undefined;
}

export async function getOwnedMerchant(
  ...args: Parameters<typeof getOwnedMerchantDetails>
) {
  return (await getOwnedMerchantDetails(...args))?.id;
}
