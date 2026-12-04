import { expect } from 'vitest';
import type { ArchiveAttempt } from '../../src/archive-ranking';
import type { QuizRoomSealManifest } from '../../src/contracts';
import { finishRoomArchive } from '../../src/finish-room-archive';
import type { ResultShardEngine } from '../../src/result-shard';
import {
  ARCHIVE_PAGE_SIZE,
  initialArchiveProgress,
} from '../../src/room-archive-types';
import { signAdmissionTicket, signBearerJwt } from '../../src/ticket';
import { writeArchivePart } from '../../src/write-archive-part';

type Worker = typeof import('../../src/index').default;
type Shard = (name: string) => ResultShardEngine;

async function makeSeal(
  eventId: string,
  roomId: string,
  rows: ArchiveAttempt[],
  now: number,
  secret: string,
  bucket: Parameters<typeof finishRoomArchive>[0]
) {
  const seal: QuizRoomSealManifest = {
    eventId,
    roomId,
    persistedCloseAtMs: now,
    eventStatus: 'completed',
    sealMode: 'persisted_close',
    attemptCount: rows.length,
    answerCount: 0,
    batchIds: [],
    batchCount: 0,
    roomChecksumSha256: 'b'.repeat(64),
    archiveEvent: { mode: 'live', merchantId: 'm' },
  };
  let progress = initialArchiveProgress;
  for (let i = 0; i < rows.length; i += ARCHIVE_PAGE_SIZE)
    progress = await writeArchivePart(
      bucket,
      seal,
      progress,
      rows.slice(i, i + ARCHIVE_PAGE_SIZE)
    );
  return {
    ...seal,
    archive: await finishRoomArchive(bucket, secret, seal, progress),
  };
}

async function getResult(
  worker: Worker,
  path: string,
  getShard: Shard,
  now: number,
  ticket?: {
    userId: string;
    customerId: string;
    eventId: string;
    roomId: string;
  }
) {
  const headers: HeadersInit = ticket
    ? {
        'X-Baci-Quiz-Ticket': await signAdmissionTicket(
          {
            ...ticket,
            merchantId: 'm',
            deviceHash: 'a'.repeat(64),
            leaderboardUsername: 'Synthetic',
            expiresAtMs: now + 60_000,
          },
          'ticket-secret'
        ),
      }
    : {
        authorization: `Bearer ${await signBearerJwt(
          {
            sub: 'u701',
            customerId: 'c701',
            merchantId: 'm',
            exp: Math.floor(now / 1000) + 3600,
          },
          'jwt-secret'
        )}`,
      };
  const env = {
    QUIZ_JWT_SECRET: 'jwt-secret',
    QUIZ_TICKET_SECRET: 'ticket-secret',
    RESULT_SHARD_COUNT: '1',
    RESULT_SHARD: {
      idFromName: (name: string) => name,
      get: (name: string) => ({
        fetch: async (url: string, init: RequestInit) => {
          const body = JSON.parse(String(init.body));
          return Response.json(
            url.endsWith('/internal/result')
              ? await getShard(name).getAttemptResult(body)
              : await getShard(name).getPublishedLeaderboard(body)
          );
        },
      }),
    },
  };
  const response = await worker.fetch(
    new Request(`https://quiz.test${path}`, {
      headers,
    }),
    env as never
  );
  expect(response.status).toBe(200);
  return response.json();
}

async function getMaterialization(
  worker: Worker,
  eventId: string,
  getShard: Shard
) {
  const materialized = await worker.fetch(
    new Request(
      `https://quiz.test/api/quiz/admin/materialize-shards?eventId=${eventId}`,
      {
        headers: { Authorization: 'Bearer coordinator-secret' },
      }
    ),
    {
      QUIZ_INTERNAL_COORDINATOR_SECRET: 'coordinator-secret',
      RESULT_SHARD: {
        idFromName: (name: string) => name,
        get: (name: string) => ({
          fetch: async (url: string) =>
            Response.json(
              getShard(name).isEventMaterialized(
                new URL(url).searchParams.get('eventId') ?? ''
              )
            ),
        }),
      },
    } as never
  );
  expect(materialized.status).toBe(200);
  return materialized.json();
}

export const archivePublicationFixture = {
  suppressedAttemptId: 'b8400000-0000-4000-8000-000000000001',
  deletedCustomerId: 'b8400000-0000-4000-8000-000000000002',
  checkpoint(name: string, version: string, eventId: string) {
    if (name === 'get_quiz_edge_reconciliation_status_v2')
      return { archiveMerchantId: 'm', archiveMode: 'live' };
    if (name === 'read_quiz_archive_activation_privacy_v3')
      return {
        revision: 0,
        blockedAttemptIds: [],
        blockedCustomerIds: [],
        deletedCustomerIds: ['b8400000-0000-4000-8000-000000000002'],
        suppressedAttemptIds: ['b8400000-0000-4000-8000-000000000001'],
        nextCursor: null,
      };
    if (name === 'seal_quiz_archive_activation_privacy_v3')
      return { sealed: true, revision: 0 };
    if (name === 'commit_quiz_archive_publication_v3')
      return {
        eventId,
        publicationVersion: version,
        revision: 0,
        committed: true,
      };
    if (name === 'activate_quiz_edge_archive_v3')
      return {
        archivePublicationVersion: version,
        archiveReadyForActivation: true,
      };
  },
  redactedEntries: expect.arrayContaining([
    expect.objectContaining({
      rank: 1,
      displayName: expect.not.stringMatching('Player 0'),
    }),
    expect.objectContaining({
      rank: 2,
      displayName: expect.not.stringMatching('Player 1'),
    }),
  ]),
  makeSeal,
  getResult,
  getMaterialization,
};
