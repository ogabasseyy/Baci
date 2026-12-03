import { z } from 'zod';
import { QuizRoomError } from './contracts';
import { sha256Hex } from './crypto';
import {
  consumeAttestationTokenInShard,
  reindexCustomerEmailInShards,
} from './edge-admission-email-reindex';
import { rollbackShardOwner } from './edge-admission-purge';
import { deterministicUuidFromHex } from './edge-control-state-cache';

export interface StoredCustomerSummary {
  admissionId?: string;
  userId?: string;
  deviceHash?: string;
  normalizedEmailHash?: string;
  normalizedEmailHashes?: string[];
  staleEmailHashes?: string[];
  checkInRequestId?: string;
  provisional?: boolean;
  provisionalExpiresAtMs?: number;
  releasing?: boolean;
}

export async function readCommittedCustomerAdmissionWithRetry(
  getCoordinatorStub: (name: string) => { fetch: typeof fetch },
  custShard: string,
  custKey: string
): Promise<StoredCustomerSummary | null> {
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const res = await getCoordinatorStub(custShard).fetch(
        'https://coord.internal/internal/edge-claim-purge',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ key: custKey, readOnly: true }),
        }
      );
      if (res.ok) {
        const body = (await res.json().catch(() => null)) as {
          deleted?: unknown;
          previous?: StoredCustomerSummary;
        } | null;
        if (
          body &&
          typeof body === 'object' &&
          typeof body.deleted === 'boolean'
        ) {
          return body.previous ?? null;
        }
      }
    } catch {
      // Retry transient shard read failure before failing rollback.
    }
  }
  throw new QuizRoomError(
    'QUIZ_ADMISSION_ROLLBACK_FAILED',
    'Failed to verify customer shard before rolling back partial admission',
    503
  );
}

export async function readCancelledRequestReplacementId(
  getCoordinatorStub: (name: string) => { fetch: typeof fetch },
  eventId: string,
  customerId: string,
  rootCheckInRequestId: string
): Promise<string | null> {
  const custHash = await sha256Hex(`${eventId}:${customerId}`);
  const custShard = `edge-adm-cust:${eventId}:${custHash.slice(0, 2)}`;
  const res = await getCoordinatorStub(custShard)
    .fetch('https://coord.internal/internal/edge-claim-purge', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        key: `chk_req_gen:${rootCheckInRequestId}`,
        readOnly: true,
      }),
    })
    .catch(() => null);
  if (!res?.ok) return null;
  const body = (await res.json().catch(() => null)) as {
    previous?: unknown;
  } | null;
  const gen =
    typeof body?.previous === 'number' &&
    Number.isInteger(body.previous) &&
    body.previous >= 1
      ? body.previous
      : 0;
  if (gen < 1) return null;
  return deterministicUuidFromHex(
    await sha256Hex(
      `chk-req-retry:${eventId}:${customerId}:${rootCheckInRequestId}:${gen}`
    )
  );
}

/**
 * Atomically releases a PROVISIONAL origin-reserved admission on edge when the
 * subsequent origin PostgreSQL RPC rolls back. The check-and-delete of the customer
 * shard runs in a single DO transaction so concurrent finalization can never be undone.
 */
export async function releaseOriginAdmissionFromShards(params: {
  getCoordinatorStub: (name: string) => { fetch: typeof fetch };
  eventId: string;
  customerId: string;
  checkInRequestId: string;
  rootCheckInRequestId?: string;
  deviceHash?: string;
  normalizedEmailHash?: string;
}): Promise<{ released: boolean }> {
  const custHash = await sha256Hex(`${params.eventId}:${params.customerId}`);
  const custShard = `edge-adm-cust:${params.eventId}:${custHash.slice(0, 2)}`;
  const custKey = `cust:${params.eventId}:${params.customerId}`;
  const delRes = await params
    .getCoordinatorStub(custShard)
    .fetch('https://coord.internal/internal/edge-claim-purge', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        key: custKey,
        requireProvisionalRequestId: params.checkInRequestId,
        ...(params.rootCheckInRequestId
          ? { rootCheckInRequestId: params.rootCheckInRequestId }
          : {}),
      }),
    });
  if (!delRes.ok) {
    throw new QuizRoomError(
      'QUIZ_ADMISSION_ROLLBACK_FAILED',
      `Failed to release customer admission shard (${delRes.status})`,
      503
    );
  }
  const delBody = (await delRes.json().catch(() => null)) as {
    deleted?: unknown;
    previous?: StoredCustomerSummary;
  } | null;
  if (typeof delBody?.deleted !== 'boolean') {
    throw new QuizRoomError(
      'QUIZ_ADMISSION_ROLLBACK_FAILED',
      'Customer release endpoint returned an invalid response',
      503
    );
  }
  if (!delBody.deleted || !delBody.previous) {
    // Even if custShard had no customer record (e.g., lost devClaim response
    // before custShard was written), generation-safely roll back any uncertain
    // dependent device/email claims matching this checkInRequestId.
    const orphanCleanups: Promise<void>[] = [];
    if (params.deviceHash) {
      orphanCleanups.push(
        rollbackShardOwner(
          params.getCoordinatorStub,
          `edge-adm-dev:${params.eventId}:${params.deviceHash.slice(0, 2)}`,
          `dev:${params.eventId}:${params.deviceHash}`,
          params.customerId,
          params.checkInRequestId
        )
      );
    }
    if (params.normalizedEmailHash) {
      orphanCleanups.push(
        rollbackShardOwner(
          params.getCoordinatorStub,
          `edge-adm-email:${params.eventId}:${params.normalizedEmailHash.slice(0, 2)}`,
          `email:${params.eventId}:${params.normalizedEmailHash}`,
          params.customerId,
          params.checkInRequestId
        )
      );
    }
    if (orphanCleanups.length > 0) await Promise.all(orphanCleanups);
    return { released: false };
  }
  const prev = delBody.previous;
  const emailHashes = new Set<string>();
  if (prev.normalizedEmailHash) emailHashes.add(prev.normalizedEmailHash);
  for (const h of prev.normalizedEmailHashes ?? []) {
    if (h) emailHashes.add(h);
  }
  const cleanups: Promise<void>[] = [];
  if (prev.deviceHash) {
    cleanups.push(
      rollbackShardOwner(
        params.getCoordinatorStub,
        `edge-adm-dev:${params.eventId}:${prev.deviceHash.slice(0, 2)}`,
        `dev:${params.eventId}:${prev.deviceHash}`,
        params.customerId,
        params.checkInRequestId
      )
    );
  }
  for (const emailHash of emailHashes) {
    cleanups.push(
      rollbackShardOwner(
        params.getCoordinatorStub,
        `edge-adm-email:${params.eventId}:${emailHash.slice(0, 2)}`,
        `email:${params.eventId}:${emailHash}`,
        params.customerId,
        params.checkInRequestId
      )
    );
  }
  if (cleanups.length > 0) await Promise.all(cleanups);

  // Step 3: Only delete customer metadata AFTER all dependent dev/email shards are released.
  const finishRes = await params
    .getCoordinatorStub(custShard)
    .fetch('https://coord.internal/internal/edge-claim-purge', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        key: custKey,
        expectedOwnerId: 'finalize_release',
        requireProvisionalRequestId: params.checkInRequestId,
      }),
    });
  if (!finishRes.ok) {
    throw new QuizRoomError(
      'QUIZ_ADMISSION_ROLLBACK_FAILED',
      `Failed to finalize customer release (${finishRes.status})`,
      503
    );
  }
  const finishBody = (await finishRes.json().catch(() => null)) as {
    deleted?: unknown;
  } | null;
  if (typeof finishBody?.deleted !== 'boolean') {
    throw new QuizRoomError(
      'QUIZ_ADMISSION_ROLLBACK_FAILED',
      'Customer release endpoint returned an invalid response',
      503
    );
  }
  return { released: true };
}

export {
  consumeAttestationTokenInShard,
  reindexCustomerEmailInShards,
} from './edge-admission-email-reindex';
export { finalizeOriginAdmissionInShards } from './edge-admission-finalize';
export { cleanupReplacedProvisionalClaims } from './edge-control-state-cache';

const hex64 = z
  .string()
  .trim()
  .regex(/^[0-9a-f]{64}$/i)
  .transform((s) => s.toLowerCase());
const shortId = z.string().trim().min(1).max(128);

const reindexEmailSchema = z.object({
  action: z.literal('reindex_email'),
  eventId: z.string().trim().uuid(),
  customerId: shortId,
  normalizedEmailHash: hex64.optional(),
  clearEmailHash: hex64.optional(),
  fenceRevisionId: shortId.optional(),
  stageOnly: z.boolean().optional(),
  commitFenceRevisionId: shortId.optional(),
  rollbackFenceRevisionId: shortId.optional(),
  retentionExpiresAtMs: z.number().finite().positive(),
});

const attestationTokenSchema = z.object({
  action: z.literal('consume_attestation_token'),
  tokenHash: hex64,
  tokenIssuedAtMs: z.number().finite().nonnegative(),
});

export async function tryHandleEmailOrAttestationSync(
  rawBody: unknown,
  getCoordinatorStub: (name: string) => { fetch: typeof fetch },
  jsonResponse: (data: unknown, status?: number) => Response
): Promise<Response | null> {
  const att = attestationTokenSchema.safeParse(rawBody);
  if (att.success) {
    return jsonResponse({
      ok: true,
      ...(await consumeAttestationTokenInShard({
        getCoordinatorStub,
        ...att.data,
      })),
    });
  }
  const reindex = reindexEmailSchema.safeParse(rawBody);
  if (reindex.success) {
    return jsonResponse({
      ok: true,
      ...(await reindexCustomerEmailInShards({
        getCoordinatorStub,
        ...reindex.data,
      })),
    });
  }
  return null;
}
