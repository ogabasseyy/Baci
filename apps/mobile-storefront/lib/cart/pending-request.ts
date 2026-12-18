import * as SecureStore from 'expo-secure-store';

export interface PendingCartRequest {
  actor: string;
  operationId: string;
  body: unknown;
}
const queues = new Map<string, Promise<void>>();
const chunkSize = 1200;
const maxChunks = 64;
function key(merchant: string): string {
  if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(merchant))
    throw new Error('Invalid cart merchant');
  return `baci.cart.pending.${merchant.toLowerCase()}`;
}
async function locked<T>(
  merchant: string,
  run: (base: string) => Promise<T>
): Promise<T> {
  const base = key(merchant);
  const result = (queues.get(base) ?? Promise.resolve()).then(() => run(base));
  const tail = result.then(
    () => undefined,
    () => undefined
  );
  queues.set(base, tail);
  try {
    return await result;
  } catch {
    throw new Error('Cart request storage unavailable');
  } finally {
    if (queues.get(base) === tail) queues.delete(base);
  }
}
interface Manifest {
  count: number;
  ready: boolean;
  slot?: 'a' | 'b';
}
function chunkKey(
  base: string,
  slot: 'a' | 'b' | undefined,
  index: number
): string {
  return slot ? `${base}.${slot}.${index}` : `${base}.${index}`;
}
async function manifest(base: string): Promise<Manifest | null> {
  const value = await SecureStore.getItemAsync(base);
  if (value === null) return null;
  const raw: unknown = JSON.parse(value);
  if (
    !raw ||
    typeof raw !== 'object' ||
    !('count' in raw) ||
    !Number.isInteger(raw.count) ||
    typeof raw.count !== 'number' ||
    raw.count < 1 ||
    raw.count > maxChunks ||
    !('ready' in raw) ||
    typeof raw.ready !== 'boolean' ||
    ('slot' in raw &&
      raw.slot !== undefined &&
      raw.slot !== 'a' &&
      raw.slot !== 'b')
  )
    throw new Error('Invalid pending cart manifest');
  const slot =
    'slot' in raw && (raw.slot === 'a' || raw.slot === 'b')
      ? raw.slot
      : undefined;
  return { count: raw.count, ready: raw.ready, slot };
}
async function remove(
  base: string,
  count: number,
  slot?: 'a' | 'b'
): Promise<void> {
  // Keep the manifest until all chunks have been removed: failed cleanup is retryable.
  for (let i = 0; i < count; i++)
    await SecureStore.deleteItemAsync(chunkKey(base, slot, i));
  await SecureStore.deleteItemAsync(base);
}
async function read(base: string): Promise<PendingCartRequest | null> {
  const index = await manifest(base);
  if (!index) return null;
  if (!index.ready) {
    await remove(base, index.count, index.slot);
    return null;
  }
  let encoded = '';
  for (let i = 0; i < index.count; i++) {
    const chunk = await SecureStore.getItemAsync(chunkKey(base, index.slot, i));
    if (chunk === null || chunk.length > chunkSize)
      throw new Error('Incomplete cart request');
    encoded += chunk;
  }
  const value: unknown = JSON.parse(decodeURIComponent(encoded));
  if (
    !value ||
    typeof value !== 'object' ||
    !('actor' in value) ||
    typeof value.actor !== 'string' ||
    !value.actor ||
    !('operationId' in value) ||
    typeof value.operationId !== 'string' ||
    !value.operationId ||
    value.operationId.length > 128 ||
    !('body' in value)
  )
    throw new Error('Invalid cart request');
  return {
    actor: value.actor,
    operationId: value.operationId,
    body: value.body,
  };
}
function encodeRequestChunks(request: PendingCartRequest): string[] {
  if (
    !request.actor ||
    !request.operationId ||
    request.operationId.length > 128
  )
    throw new Error('Invalid cart request');
  // ASCII encoding keeps each SecureStore value bounded in bytes, including Unicode options.
  const encoded = encodeURIComponent(JSON.stringify(request));
  const count = Math.ceil(encoded.length / chunkSize);
  if (count < 1 || count > maxChunks) throw new Error('Cart request too large');
  const chunks: string[] = [];
  for (let i = 0; i < count; i++) {
    chunks.push(encoded.slice(i * chunkSize, (i + 1) * chunkSize));
  }
  return chunks;
}

/** One sent intent, not an offline queue. Authority never enters display persistence. */
export const pendingCartRequest = {
  read: (merchant: string) => locked(merchant, read),
  save: (merchant: string, request: PendingCartRequest) =>
    locked(merchant, async (base) => {
      const existing = await read(base);
      if (existing) {
        if (JSON.stringify(existing) === JSON.stringify(request)) return;
        throw new Error('Unresolved cart request');
      }
      const chunks = encodeRequestChunks(request);
      await SecureStore.setItemAsync(
        base,
        JSON.stringify({ count: chunks.length, ready: false })
      );
      for (let i = 0; i < chunks.length; i++)
        await SecureStore.setItemAsync(chunkKey(base, undefined, i), chunks[i]);
      // Callers may transmit only after this final write has completed.
      await SecureStore.setItemAsync(
        base,
        JSON.stringify({ count: chunks.length, ready: true })
      );
    }),
  replace: (
    merchant: string,
    expectedOperationId: string,
    request: PendingCartRequest
  ) =>
    locked(merchant, async (base) => {
      const existing = await read(base);
      if (existing?.operationId !== expectedOperationId)
        throw new Error('Unresolved cart request');
      const oldIndex = await manifest(base);
      const nextSlot: 'a' | 'b' = oldIndex?.slot === 'b' ? 'a' : 'b';
      const chunks = encodeRequestChunks(request);
      for (let i = 0; i < chunks.length; i++)
        await SecureStore.setItemAsync(chunkKey(base, nextSlot, i), chunks[i]);
      await SecureStore.setItemAsync(
        base,
        JSON.stringify({ count: chunks.length, ready: true, slot: nextSlot })
      );
      if (oldIndex) {
        for (let i = 0; i < oldIndex.count; i++) {
          try {
            await SecureStore.deleteItemAsync(chunkKey(base, oldIndex.slot, i));
          } catch {
            // Prior slot chunks are orphaned safely after manifest swap.
          }
        }
      }
    }),
  clear: (merchant: string, operationId: string) =>
    locked(merchant, async (base) => {
      const request = await read(base);
      if (request?.operationId !== operationId) return;
      const index = await manifest(base);
      if (index) {
        // An interrupted deletion must recover as cleanup, never as a corrupt replay.
        await SecureStore.setItemAsync(
          base,
          JSON.stringify({ ...index, ready: false })
        );
        await remove(base, index.count, index.slot);
      }
    }),
};
export type PendingCartReceiptStore = Pick<
  typeof pendingCartRequest,
  'clear' | 'read' | 'save'
> &
  Partial<Pick<typeof pendingCartRequest, 'replace'>>;
