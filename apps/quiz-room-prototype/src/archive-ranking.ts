import type { RoomStorageBackend } from './sqlite-adapter';

export interface ArchiveAttempt {
  attemptId: string;
  customerId: string;
  userId: string;
  merchantId: string;
  leaderboardUsername: string;
  status: string;
  score: number;
  elapsedMs: number;
  submittedAtMs: number | null;
  blocked: boolean;
  deleted: boolean;
  totalQuestions: number;
}

export type RankedAttempt = ArchiveAttempt & {
  rank: number;
  submittedAtMs: number;
};
type CandidateRow = {
  negative_score: number;
  elapsed: number;
  submitted: number;
  id: string;
  body: string;
};

export class ArchiveRanking {
  constructor(private readonly storage: RoomStorageBackend) {
    storage.exec(`CREATE TABLE IF NOT EXISTS archive_candidates (
      id TEXT PRIMARY KEY, customer TEXT NOT NULL, negative_score INTEGER NOT NULL,
      elapsed INTEGER NOT NULL, submitted INTEGER NOT NULL, body TEXT NOT NULL, excluded INTEGER NOT NULL DEFAULT 0
    ); CREATE INDEX IF NOT EXISTS archive_alternates ON archive_candidates(customer,excluded,negative_score,elapsed,submitted,id);
    CREATE TABLE IF NOT EXISTS archive_best(customer TEXT PRIMARY KEY,id TEXT NOT NULL,negative_score INTEGER NOT NULL,elapsed INTEGER NOT NULL,submitted INTEGER NOT NULL);
    CREATE UNIQUE INDEX IF NOT EXISTS archive_best_order ON archive_best(negative_score,elapsed,submitted,id);
    CREATE TABLE IF NOT EXISTS archive_rank_anchors(rank INTEGER PRIMARY KEY,negative_score INTEGER NOT NULL,elapsed INTEGER NOT NULL,submitted INTEGER NOT NULL,id TEXT NOT NULL);`);
  }

  add(attempts: readonly ArchiveAttempt[]) {
    this.storage.transactionSync(() => {
      for (const attempt of attempts) {
        if (
          !['submitted', 'scored'].includes(attempt.status) ||
          attempt.blocked ||
          attempt.deleted ||
          attempt.submittedAtMs === null
        )
          continue;
        this.storage.exec(
          'INSERT OR IGNORE INTO archive_candidates(id,customer,negative_score,elapsed,submitted,body) VALUES(?,?,?,?,?,?)',
          attempt.attemptId,
          attempt.customerId,
          -attempt.score,
          attempt.elapsedMs,
          attempt.submittedAtMs,
          JSON.stringify(attempt)
        );
        this.storage.exec(
          `INSERT INTO archive_best(customer,id,negative_score,elapsed,submitted)
          SELECT customer,id,negative_score,elapsed,submitted FROM archive_candidates WHERE id=? AND excluded=0
          ON CONFLICT(customer) DO UPDATE SET id=excluded.id,negative_score=excluded.negative_score,elapsed=excluded.elapsed,submitted=excluded.submitted
          WHERE (excluded.negative_score,excluded.elapsed,excluded.submitted,excluded.id)<(archive_best.negative_score,archive_best.elapsed,archive_best.submitted,archive_best.id)`,
          attempt.attemptId
        );
      }
    });
  }

  exclude(attemptIds: readonly string[]) {
    this.storage.transactionSync(() => {
      for (const id of attemptIds) {
        const row = this.storage.exec<{ customer: string }>(
          'SELECT customer FROM archive_candidates WHERE id=?',
          id
        ).rows[0];
        if (!row) continue;
        this.storage.exec(
          'UPDATE archive_candidates SET excluded=1 WHERE id=?',
          id
        );
        this.storage.exec(
          'DELETE FROM archive_best WHERE customer=?',
          row.customer
        );
        this.storage.exec(
          `INSERT INTO archive_best(customer,id,negative_score,elapsed,submitted)
          SELECT customer,id,negative_score,elapsed,submitted FROM archive_candidates WHERE customer=? AND excluded=0
          ORDER BY negative_score,elapsed,submitted,id LIMIT 1`,
          row.customer
        );
      }
      // The prior keyset anchors no longer represent the new rank positions.
      this.prepare();
    });
  }

  prepare() {
    this.storage.exec('DELETE FROM archive_rank_anchors');
  }

  count(): number {
    return (
      this.storage.exec<{ n: number }>('SELECT count(*) AS n FROM archive_best')
        .rows[0]?.n ?? 0
    );
  }

  page(afterRank: number, limit: number): RankedAttempt[] {
    const anchor = this.storage.exec<{
      negative_score: number;
      elapsed: number;
      submitted: number;
      id: string;
    }>(
      'SELECT negative_score,elapsed,submitted,id FROM archive_rank_anchors WHERE rank=?',
      afterRank
    ).rows[0];
    const base =
      'SELECT b.negative_score,b.elapsed,b.submitted,b.id,c.body FROM archive_best b JOIN archive_candidates c ON c.id=b.id';
    const order =
      ' ORDER BY b.negative_score,b.elapsed,b.submitted,b.id LIMIT ?';
    const rows = anchor
      ? this.storage.exec<CandidateRow>(
          `${base} WHERE (b.negative_score,b.elapsed,b.submitted,b.id)>(?,?,?,?)${order}`,
          anchor.negative_score,
          anchor.elapsed,
          anchor.submitted,
          anchor.id,
          limit
        ).rows
      : this.storage.exec<CandidateRow>(
          `${base + order} OFFSET ?`,
          limit,
          afterRank
        ).rows;
    const last = rows.at(-1);
    if (last)
      this.storage.exec(
        'INSERT OR REPLACE INTO archive_rank_anchors VALUES(?,?,?,?,?)',
        afterRank + rows.length,
        last.negative_score,
        last.elapsed,
        last.submitted,
        last.id
      );
    return rows.map((row, i) => ({
      ...(JSON.parse(String(row.body)) as RankedAttempt),
      rank: afterRank + i + 1,
    }));
  }
}
