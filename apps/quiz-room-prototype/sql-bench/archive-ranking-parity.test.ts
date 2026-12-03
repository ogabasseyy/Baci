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
import { ArchiveRanking } from '../src/archive-ranking';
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

test('sealed room ranking matches the deployed SQL ranking definition on identical eligible attempts', (t) => {
  if (process.getuid?.() === 0) {
    t.skip('PostgreSQL initdb requires an unprivileged local user');
    return;
  }
  const bin = postgresBinDirectory();
  if (!bin) {
    t.skip(
      'Install a local PostgreSQL server or set PG_BIN to its binary directory'
    );
    return;
  }
  for (const binary of ['initdb', 'pg_ctl', 'postgres', 'psql']) {
    try {
      accessSync(join(bin, binary), constants.X_OK);
    } catch {
      t.skip(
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
