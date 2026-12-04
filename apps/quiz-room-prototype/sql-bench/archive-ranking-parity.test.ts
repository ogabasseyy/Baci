import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  accessSync,
  constants,
  mkdtempSync,
  readFileSync,
  rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { settleArchiveCandidates } from '../src/archive-candidates';
import { ArchiveRanking, type RankedAttempt } from '../src/archive-ranking';
import { NodeSqliteAdapter } from '../src/node-sqlite-adapter';

const uuid = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const eventId = uuid(100);
const migration = new URL(
  '../../../supabase/migrations/20260812183000_quiz_millisecond_tiebreak_alias_fix.sql',
  import.meta.url
);

function attempt(
  id: number,
  customer: number,
  score: number,
  elapsedMs: number,
  blocked = false
) {
  return {
    attemptId: uuid(id),
    customerId: uuid(customer),
    userId: uuid(customer + 100),
    merchantId: uuid(99),
    leaderboardUsername: `player-${customer}`,
    status: 'submitted' as const,
    score,
    elapsedMs,
    submittedAtMs: 1_800_000_000_123,
    blocked,
    deleted: false,
    totalQuestions: 12,
  };
}

function postgresBinDirectory(): string | undefined {
  const override = process.env.PG_BIN?.trim();
  if (override) return override;
  const detected = spawnSync('pg_config', ['--bindir'], { encoding: 'utf8' });
  if (detected.status === 0) return detected.stdout.trim() || undefined;
}

const settlementMigration = new URL(
  '../../../supabase/migrations/20261203120200_quiz_edge_candidate_settlement_gigl_scope.sql',
  import.meta.url
);

function sqlString(value: string): string {
  return `'${value.replaceAll("'", "''")}'`;
}

async function assertWorkerCandidateParity(sql: (input: string) => string) {
  const productionSql = readFileSync(settlementMigration, 'utf8');
  const functionDefinition = (name: string) => {
    const marker = `CREATE FUNCTION ${name}(`;
    const start = productionSql.indexOf(marker);
    const end = productionSql.indexOf('\n$$;', start);
    assert.ok(start >= 0 && end > start, `Missing SQL function ${name}`);
    return productionSql.slice(start, end + '\n$$;'.length);
  };
  const secret = 'synthetic-cross-runtime-archive-key';
  const version = 'a'.repeat(64);
  const roomIds = [`${eventId}:room-0000`, `${eventId}:room-0001`];
  const roomArray = `ARRAY[${roomIds.map(sqlString).join(',')}]`;
  const outcome = {
    committed: true,
    nextCursor: null,
    excludedAttemptIds: [],
    awardAttemptIds: [],
  };
  // An existing receipt exercises the production RPC's validation and replay gates
  // without provisioning or transferring a prize in this isolated database.
  sql(`CREATE SCHEMA auth;
    CREATE SCHEMA extensions;
    CREATE EXTENSION pgcrypto WITH SCHEMA extensions;
    CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql AS $$SELECT 'quiz_edge_batch_worker'::text$$;
    ALTER TABLE public.quiz_events ADD COLUMN backend_mode text;
    CREATE TABLE private.quiz_edge_archive_signing_keys (id boolean, secret text);
    CREATE TABLE private.quiz_edge_event_manifests (event_id uuid, admission_settlement_version text, expected_room_ids text[]);
    CREATE TABLE private.quiz_edge_award_receipts (event_id uuid, publication_version text, outcome jsonb);
    INSERT INTO public.quiz_events(id, backend_mode) VALUES (${sqlString(eventId)}, 'edge_rooms');
    INSERT INTO private.quiz_edge_archive_signing_keys VALUES (true, ${sqlString(secret)});
    INSERT INTO private.quiz_edge_event_manifests VALUES (${sqlString(eventId)}, 'v2_edge_manifest', ${roomArray});
    INSERT INTO private.quiz_edge_award_receipts VALUES (${sqlString(eventId)}, ${sqlString(version)}, ${sqlString(JSON.stringify(outcome))});
    ${functionDefinition('private.quiz_edge_candidate_proof_v3')}
    ${functionDefinition('public.settle_quiz_edge_candidates_v3')}`);
  const ranked: RankedAttempt[] = Array.from({ length: 501 }, (_, index) => ({
    ...attempt(
      index + 200,
      index + 800,
      100 - Math.floor(index / 10),
      501 + index
    ),
    rank: index + 1,
  }));
  for (const count of [0, 1, 499, 500, 501]) {
    const decision = await settleArchiveCandidates(
      { eventId, expectedRoomIds: roomIds },
      version,
      ranked.slice(0, count),
      {
        secret,
        async rpc(name, body) {
          assert.equal(name, 'settle_quiz_edge_candidates_v3');
          assert.equal(body.p_event_id, eventId);
          assert.equal(body.p_publication_version, version);
          assert.deepEqual(body.p_expected_room_ids, roomIds);
          assert.equal(body.p_cursor, 0);
          assert.equal(body.p_exhausted, count <= 500);
          assert.ok(Array.isArray(body.p_candidates));
          assert.equal(body.p_candidates.length, Math.min(count, 500));
          assert.equal(typeof body.p_candidate_signature, 'string');
          const candidates = `${sqlString(JSON.stringify(body.p_candidates))}::jsonb`;
          const invocation = `public.settle_quiz_edge_candidates_v3(${sqlString(eventId)},${sqlString(version)},${roomArray},${candidates},${body.p_cursor},${body.p_exhausted},`;
          if (count === 501) {
            sql(`DO $$ BEGIN
              PERFORM ${invocation}'tampered');
              RAISE EXCEPTION 'Expected rejection for a tampered candidate signature';
              EXCEPTION WHEN insufficient_privilege THEN NULL;
              END $$;`);
          }
          return JSON.parse(
            sql(
              `SELECT ${invocation}${sqlString(String(body.p_candidate_signature))});`
            )
          );
        },
      }
    );
    assert.deepEqual(decision, { excludedAttemptIds: [], awardAttemptIds: [] });
  }
}

test('local PostgreSQL archive parity', async (t) => {
  const unavailable = (reason: string) => {
    if (process.env.PG_BIN?.trim()) assert.fail(reason);
    t.skip(reason);
  };
  if (process.getuid?.() === 0) {
    unavailable('PostgreSQL initdb requires an unprivileged local user');
    return;
  }
  const bin = postgresBinDirectory();
  if (!bin) {
    unavailable(
      'Install a local PostgreSQL server or set PG_BIN to its binary directory'
    );
    return;
  }
  for (const binary of ['initdb', 'pg_ctl', 'postgres', 'psql']) {
    try {
      accessSync(join(bin, binary), constants.X_OK);
    } catch {
      unavailable(
        `PostgreSQL binary ${binary} is unavailable in ${bin}; set PG_BIN to the server binary directory`
      );
      return;
    }
  }
  const rooms = [
    [attempt(1, 10, 12, 1800, true), attempt(7, 20, 10, 2900)],
    [
      attempt(4, 10, 10, 2900),
      attempt(9, 20, 3, 2500),
      attempt(3, 30, 7, 2000),
    ],
  ];
  const dir = mkdtempSync(join(tmpdir(), 'quiz-pg-'));
  const data = join(dir, 'data');
  let running = false;
  const sqlite = new NodeSqliteAdapter();
  try {
    execFileSync(
      join(bin, 'initdb'),
      ['-D', data, '-A', 'trust', '--no-locale', '-U', 'postgres'],
      { stdio: 'pipe' }
    );
    execFileSync(
      join(bin, 'pg_ctl'),
      [
        '-D',
        data,
        '-l',
        join(dir, 'postgres.log'),
        '-o',
        `-k ${dir} -h ''`,
        '-w',
        'start',
      ],
      { stdio: 'pipe' }
    );
    running = true;
    const sql = (input: string) =>
      execFileSync(
        join(bin, 'psql'),
        [
          '-X',
          '-qAt',
          '-v',
          'ON_ERROR_STOP=1',
          '-h',
          dir,
          '-U',
          'postgres',
          '-d',
          'postgres',
        ],
        { input, encoding: 'utf8' }
      ).trim();
    await t.test(
      'sealed room ranking matches the SQL ranking definition',
      () => {
        sql(`CREATE SCHEMA private;
        CREATE TABLE public.quiz_events(id uuid PRIMARY KEY, contract_version integer, results_published_at timestamptz);
        CREATE TABLE public.quiz_attempts(id uuid, event_id uuid, customer_id uuid, score integer, started_at timestamptz, submitted_at timestamptz, status text);
        CREATE TABLE public.quiz_attempt_signal_flags(attempt_id uuid, severity text);`);
        sql(readFileSync(migration, 'utf8'));
        const ranking = new ArchiveRanking(sqlite);
        for (const room of rooms) {
          ranking.add(room);
          for (const a of room) {
            sql(`INSERT INTO public.quiz_attempts VALUES ('${a.attemptId}','${eventId}','${a.customerId}',${a.score},
            to_timestamp(${a.submittedAtMs - a.elapsedMs}/1000.0),to_timestamp(${a.submittedAtMs}/1000.0),'submitted');`);
            if (a.blocked)
              sql(
                `INSERT INTO public.quiz_attempt_signal_flags VALUES ('${a.attemptId}','block')`
              );
          }
        }
        ranking.prepare();
        const expected = sql(
          `SELECT attempt_id FROM private.quiz_ranked_candidates_v2('${eventId}') ORDER BY rank`
        ).split('\n');
        assert.deepEqual(expected, [uuid(4), uuid(7), uuid(3)]);
        assert.deepEqual(
          ranking.page(0, 500).map((a) => a.attemptId),
          expected
        );
      }
    );
    await t.test(
      'PostgreSQL validates Worker candidate HMACs at page boundaries',
      () => assertWorkerCandidateParity(sql)
    );
  } finally {
    sqlite.close();
    if (running)
      execFileSync(
        join(bin, 'pg_ctl'),
        ['-D', data, '-m', 'immediate', '-w', 'stop'],
        { stdio: 'pipe' }
      );
    rmSync(dir, { recursive: true, force: true });
  }
});
