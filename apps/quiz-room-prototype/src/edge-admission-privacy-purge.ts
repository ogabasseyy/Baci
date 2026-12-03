import { QuizRoomError } from './contracts';
import { sha256Hex } from './crypto';

const PURGE_CONCURRENCY = 20;

async function assertPurgeResponseOk(
  res: Response,
  errorMessage: string
): Promise<{ deleted: boolean; previous?: unknown }> {
  if (!res.ok) {
    throw new QuizRoomError(
      'QUIZ_PRIVACY_PURGE_FAILED',
      `${errorMessage} (${res.status})`,
      503
    );
  }
  const body = (await res.json().catch(() => null)) as {
    deleted?: unknown;
    previous?: unknown;
  } | null;
  if (!body || typeof body !== 'object' || typeof body.deleted !== 'boolean') {
    throw new QuizRoomError(
      'QUIZ_PRIVACY_PURGE_FAILED',
      `${errorMessage} (invalid response payload)`,
      503
    );
  }
  return { deleted: body.deleted, previous: body.previous };
}

async function purgeSingleDeletedCustomer(
  getCoordinatorStub: (name: string) => { fetch: typeof fetch },
  eventId: string,
  customerId: string,
  nowMs: number
): Promise<void> {
  const custHash = await sha256Hex(`${eventId}:${customerId}`);
  const custShard = `edge-adm-cust:${eventId}:${custHash.slice(0, 2)}`;
  const custKey = `cust:${eventId}:${customerId}`;
  const fenceKey = `deleted_cust:${eventId}:${customerId}`;

  // Single atomic DO call installs durable deletion fence AND reads customer metadata.
  const readRes = await getCoordinatorStub(custShard).fetch(
    'https://coord.internal/internal/edge-claim-purge',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        key: custKey,
        readOnly: true,
        installDeletionFenceKey: fenceKey,
        fenceNowMs: nowMs,
      }),
    }
  );
  const readBody = await assertPurgeResponseOk(
    readRes,
    'Failed to fence/read customer admission shard'
  );
  const prev = readBody.previous as
    | {
        deviceHash?: string;
        staleDeviceHashes?: string[];
        normalizedEmailHash?: string;
        normalizedEmailHashes?: string[];
      }
    | undefined;

  const deleteEmailFence = async () => {
    const res = await getCoordinatorStub(custShard).fetch(
      'https://coord.internal/internal/edge-claim-purge',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key: `email_fence:${eventId}:${customerId}` }),
      }
    );
    await assertPurgeResponseOk(res, 'Failed to delete customer email fence');
  };
  if (!prev) {
    await deleteEmailFence();
    return;
  }

  const deviceHashes = new Set<string>(prev.staleDeviceHashes ?? []);
  if (prev.deviceHash) deviceHashes.add(prev.deviceHash);
  const emailHashes = new Set<string>(prev.normalizedEmailHashes ?? []);
  if (prev.normalizedEmailHash) emailHashes.add(prev.normalizedEmailHash);

  const followups: Promise<Response>[] = [];
  for (const deviceHash of deviceHashes) {
    if (!deviceHash) continue;
    followups.push(
      getCoordinatorStub(
        `edge-adm-dev:${eventId}:${deviceHash.slice(0, 2)}`
      ).fetch('https://coord.internal/internal/edge-claim-purge', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          key: `dev:${eventId}:${deviceHash}`,
          expectedOwnerId: customerId,
        }),
      })
    );
  }
  for (const emailHash of emailHashes) {
    if (!emailHash) continue;
    followups.push(
      getCoordinatorStub(
        `edge-adm-email:${eventId}:${emailHash.slice(0, 2)}`
      ).fetch('https://coord.internal/internal/edge-claim-purge', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          key: `email:${eventId}:${emailHash}`,
          expectedOwnerId: customerId,
        }),
      })
    );
  }
  if (followups.length > 0) {
    const results = await Promise.all(followups);
    await Promise.all(
      results.map((r) =>
        assertPurgeResponseOk(r, 'Failed to purge dependent admission shard')
      )
    );
  }

  const delRes = await getCoordinatorStub(custShard).fetch(
    'https://coord.internal/internal/edge-claim-purge',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key: custKey }),
    }
  );
  await assertPurgeResponseOk(
    delRes,
    'Failed to delete customer admission shard'
  );
  await deleteEmailFence();
}

/**
 * Installs durable deletion fences and purges dependent device/email shards in
 * bounded parallel batches so 500-customer privacy pages complete well within
 * the upstream caller deadline.
 */
export async function purgeDeletedCustomersFromAdmissionShards(params: {
  getCoordinatorStub: (name: string) => { fetch: typeof fetch };
  eventId: string;
  deletedCustomerIds: readonly string[];
  onEventCacheInvalidate?: (eventId: string) => void;
}): Promise<void> {
  params.onEventCacheInvalidate?.(params.eventId);
  const nowMs = Date.now();
  for (
    let i = 0;
    i < params.deletedCustomerIds.length;
    i += PURGE_CONCURRENCY
  ) {
    const chunk = params.deletedCustomerIds.slice(i, i + PURGE_CONCURRENCY);
    await Promise.all(
      chunk.map((customerId) =>
        purgeSingleDeletedCustomer(
          params.getCoordinatorStub,
          params.eventId,
          customerId,
          nowMs
        )
      )
    );
  }
}
