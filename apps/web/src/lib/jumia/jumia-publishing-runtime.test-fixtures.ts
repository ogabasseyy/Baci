import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { vi } from 'vitest';
import type { AcquireCreateSession } from './jumia-create-commit-store';
import { fixture, id, NOW } from './jumia-create-prepare.test-fixtures';
import type { JumiaCreateCommitFrame } from './jumia-create-product-transport';
import {
  initialJumiaCreateCheckpoint,
  type JumiaCreateSettlementWork,
} from './jumia-create-settlement';
import type { JumiaPublishingPorts } from './jumia-publishing-runtime';
import { syntheticReadback } from './jumia-publishing-runtime.readback.test-fixtures';

export function publishingFixture(
  mode: 'verified' | 'multi-group' = 'multi-group'
) {
  const { selection, committed } = fixture();
  if (mode === 'verified') {
    // R7 confirms exactly one Jumia category for the entire batch.
    const [second, first] = selection.inputs;
    second.mapping.category = structuredClone(first.mapping.category);
  }
  const { inputs: _inputs, proofId, scope, ...authority } = selection;
  const { grantRevision, localCurrency: _currency, ...destination } = scope;
  const ticket = {
    kind: 'accepted-proof',
    observationId: id(100),
    scope: {
      ...destination,
      ...authority,
      origin: 'https://vendor-api-staging.jumia.com',
    },
    grantRevision,
    openedAt: new Date(NOW - 25_000).toISOString(),
    expiresAt: new Date(NOW + 5_000).toISOString(),
  };
  const connectionMethod = 'self_authorization' as const;
  const verified = {
    ticket,
    proofId,
    selection,
    connectionMethod,
    duplicateCheckStatus: 'not_found' as const,
  };
  const credential = {
    connectionMethod,
    scope,
    proofId,
    activeBusinessClientCodes: [scope.businessClientCode],
    expiresAt: NOW + 60_000,
    accessToken: 'synthetic',
  };
  const events: string[] = [];
  const attempts = new Map<string, JumiaCreateCommitFrame>();
  const receipts: JumiaCreateSettlementWork[] = [];
  const items = new Map<string, JumiaCreateSettlementWork['items']>();
  const fault = { loseCommit: '', network: false };
  // One synthetic shop. R3 and R4 share the SQL rolling windows. R4 only
  // spends a provisional slot on COMMIT, including a lost acknowledgment.
  const slots: number[] = [];
  function reserveSlot() {
    const now = Date.now();
    if (
      slots.filter((time) => time > now - 1250).length >= 4 ||
      slots.filter((time) => time > now - 60_250).length >= 200
    )
      return null;
    return () => slots.push(now);
  }
  let finalized = false;
  const acquireR4 = vi.fn<AcquireCreateSession>(() => {
    let status: 'I' | 'T' = 'I';
    let stage = '';
    let commit: (() => void) | undefined;
    return Promise.resolve({
      getTransactionStatus: () => status,
      dispose: () => true,
      query(sql: string, args: unknown[] = []) {
        const command = sql.split(' ')[0];
        if (command === 'BEGIN') status = 'T';
        if (command === 'COMMIT' || command === 'ROLLBACK') status = 'I';
        if (command === 'COMMIT') {
          commit?.();
          events.push(`commit:${stage}`);
          if (fault.loseCommit === stage) throw new Error('lost ack');
        }
        if (command === 'SHOW')
          return Promise.resolve({ command, rows: [{ fsync: 'on' }] });
        if (command !== 'SELECT') return Promise.resolve({ command, rows: [] });
        let receipt: unknown = null;
        if (sql.includes('finalize_create_groups')) {
          if (finalized)
            return Promise.resolve({ command, rows: [{ receipt: null }] });
          stage = 'finalize';
          const packs: { wireBody: string }[] = JSON.parse(String(args[2]));
          const frames =
            mode === 'multi-group'
              ? committed(packs).frames
              : [
                  {
                    ...authority,
                    scope,
                    proofId,
                    feedGroupId: id(50),
                    categoryCode: 123,
                    attributeSetId: id(41),
                    expiresAt: NOW + 5000,
                    sellerSkus: ['SOURCE-1', 'SOURCE-2'],
                    wireSha256: createHash('sha256')
                      .update(packs[0].wireBody)
                      .digest('hex'),
                  },
                ];
          receipt = frames;
          commit = () => {
            finalized = true;
            for (const [index, frame] of frames.entries()) {
              const {
                products,
              }: {
                products: Omit<
                  JumiaCreateSettlementWork['items'][number],
                  'itemId'
                >[];
              } = JSON.parse(packs[index].wireBody);
              items.set(
                frame.feedGroupId,
                products.map(
                  ({ sellerSku, parentSku, variation }, ordinal) => ({
                    sellerSku,
                    parentSku,
                    variation,
                    itemId: id(90 + index + ordinal),
                  })
                )
              );
            }
          };
        } else if (sql.includes('commit_create_attempt')) {
          stage = 'claim';
          const frame: JumiaCreateCommitFrame = JSON.parse(String(args[0]));
          const debit = reserveSlot();
          if (debit && !attempts.has(frame.feedGroupId)) {
            receipt = { status: 'provisional', frame };
            commit = () => {
              debit();
              attempts.set(frame.feedGroupId, frame);
            };
          }
        } else if (sql.includes('record_create_receipt')) {
          stage = 'record';
          const frame: JumiaCreateCommitFrame = JSON.parse(String(args[0]));
          const { batchId, epochId, scope, feedGroupId, attemptId } = frame;
          if (isDeepStrictEqual(attempts.get(feedGroupId), frame)) {
            receipt = true;
            commit = () => {
              receipts.push({
                batchId,
                epochId,
                scope,
                feedGroupId,
                attemptId,
                feedId: String(args[1]),
                generation: '1',
                expiresAt: NOW + 60_000,
                items: items.get(feedGroupId) ?? [],
                checkpoint: initialJumiaCreateCheckpoint(),
              });
            };
          }
        } else if (sql.includes('load_create_settlement')) {
          stage = 'load';
          receipt = receipts.find((work) => work.attemptId === args[0]) ?? null;
        } else if (
          isDeepStrictEqual(receipts[0], JSON.parse(String(args[0])))
        ) {
          const work = receipts[0];
          const { checkpoint, attemptId, feedId, generation } = work;
          if (
            sql.includes('reserve_create_settlement_read') &&
            checkpoint.stage !== 'finished'
          ) {
            stage = 'reserve';
            const debit = reserveSlot();
            if (!debit)
              return Promise.resolve({ command, rows: [{ receipt: null }] });
            const reserved = {
              ...work,
              checkpoint: {
                ...checkpoint,
                spent: checkpoint.spent + 1,
                revision: checkpoint.revision + 1,
              },
            };
            receipt = {
              work: reserved,
              read: JSON.parse(String(args[1])),
              readUntil: Math.min(
                work.expiresAt,
                Math.floor(Date.now() / 1000) * 1000 + 15_000
              ),
            };
            commit = () => {
              debit();
              receipts[0] = reserved;
            };
          } else if (sql.includes('complete_create_settlement_read')) {
            stage = 'save';
            const next = JSON.parse(String(args[1]));
            receipt = {
              attemptId,
              feedId,
              generation,
              revision: next.revision,
            };
            commit = () => {
              receipts[0] = { ...work, checkpoint: next };
            };
          }
        }
        return Promise.resolve({ command, rows: [{ receipt }] });
      },
    });
  });
  const ports = {
    acquireR4,
    protectedPreflight: vi.fn<JumiaPublishingPorts['protectedPreflight']>(
      async () => ({ kind: 'disabled' })
    ),
    loadVerifiedPreflight: vi.fn<JumiaPublishingPorts['loadVerifiedPreflight']>(
      async () => verified
    ),
    dispatchCredential: vi.fn(async () => credential),
    observationCredential: vi.fn(async () => credential),
    loadAuthorizedAttempt: vi.fn<JumiaPublishingPorts['loadAuthorizedAttempt']>(
      () => {
        const work = receipts[0];
        return Promise.resolve(
          work
            ? {
                connectionMethod,
                batchId: work.batchId,
                scope,
                attemptId: work.attemptId,
                feedId: work.feedId,
                leaseDeadline: work.expiresAt,
              }
            : null
        );
      }
    ),
  } satisfies JumiaPublishingPorts;
  const wire = (url: string, init: RequestInit) => {
    events.push(String(init.method));
    if (fault.network) return Promise.reject(new Error('lost response'));
    if (init.method === 'POST')
      return Promise.resolve(
        Response.json({ feedId: id(120 + receipts.length) }, { status: 201 })
      );
    const response = syntheticReadback(url, receipts[0]);
    return Promise.resolve(
      Object.defineProperty(Response.json(response), 'url', {
        value: url,
      })
    );
  };
  return {
    takePreflightSlot: () => Boolean(reserveSlot()?.()),
    ports,
    wire,
    events,
    receipts,
    attempts,
    fault,
    ticket,
    selection,
    credential,
    verified,
  };
}
