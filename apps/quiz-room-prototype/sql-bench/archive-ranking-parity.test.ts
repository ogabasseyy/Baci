import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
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

test('sealed room ranking matches the deployed SQL ranking definition on identical eligible attempts', () => {
  const rooms = [
    [attempt(1, 10, 12, 1800, true), attempt(7, 20, 10, 2900)],
    [
      attempt(4, 10, 10, 2900),
      attempt(9, 20, 3, 2500),
      attempt(3, 30, 7, 2000),
    ],
  ];
  const bin = execFileSync('pg_config', ['--bindir'], {
    encoding: 'utf8',
  }).trim();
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
