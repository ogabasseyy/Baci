/** Query the same invoker guard as the connector on each native operation.
 * The old database raises exactly P0001/OPERATION_FAILED until contraction.
 * Never retry a failed private mutation against legacy storage.
 */
export async function isPrivateDraftStorage(client: {
  rpc: (
    name: 'builder_require_private_storage',
    args: Record<string, never>
  ) => PromiseLike<{ error: unknown }>;
}): Promise<boolean> {
  const { error } = await client.rpc('builder_require_private_storage', {});
  if (error === null) return true;
  if (
    error &&
    typeof error === 'object' &&
    'code' in error &&
    error.code === 'P0001' &&
    'message' in error &&
    error.message === 'OPERATION_FAILED'
  )
    return false;
  throw new Error('Draft storage unavailable');
}
