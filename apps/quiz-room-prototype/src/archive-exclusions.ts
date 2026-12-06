import type { ArchiveAttempt } from './archive-ranking';
import { quizPublicLeaderboardAlias } from './crypto';
import type { RoomStorageBackend } from './sqlite-adapter';

function idList(value: unknown): string[] {
  if (!Array.isArray(value) || !value.every((id) => typeof id === 'string'))
    throw new Error('Invalid frozen exclusions');
  return value;
}
export class ArchiveExclusions {
  constructor(private readonly db: RoomStorageBackend) {
    db.exec(
      'CREATE TABLE IF NOT EXISTS archive_exclusions(kind TEXT NOT NULL,id TEXT NOT NULL,PRIMARY KEY(kind,id)) WITHOUT ROWID'
    );
  }
  storePage(result: unknown): string | null {
    if (!result || typeof result !== 'object')
      throw new Error('Missing frozen exclusions');
    const page = result as Record<string, unknown>;
    if (page.nextCursor !== null && typeof page.nextCursor !== 'string')
      throw new Error('Invalid exclusion cursor');
    const entries = [
      ...idList(page.deletedCustomerIds).map((id) => ['customer', id] as const),
      ...idList(page.blockedCustomerIds).map((id) => ['customer', id] as const),
      ...idList(page.blockedAttemptIds).map((id) => ['attempt', id] as const),
      ...idList(page.suppressedAttemptIds).map(
        (id) => ['suppress', id] as const
      ),
    ];
    if (entries.length > 500) throw new Error('Oversized exclusion page');
    for (const [kind, id] of entries)
      this.db.exec(
        'INSERT OR IGNORE INTO archive_exclusions(kind,id) VALUES(?,?)',
        kind,
        id
      );
    return page.nextCursor;
  }
  async eligible(
    eventId: string,
    rows: ArchiveAttempt[]
  ): Promise<ArchiveAttempt[]> {
    if (!rows.length) return [];
    const matches = this.db.exec<{
      kind: 'customer' | 'attempt' | 'suppress';
      id: string;
    }>(
      `SELECT kind,id FROM archive_exclusions
       WHERE (kind='customer' AND id IN (SELECT value FROM json_each(?)))
          OR (kind IN ('attempt','suppress') AND id IN (SELECT value FROM json_each(?)))`,
      JSON.stringify(rows.map((row) => row.customerId)),
      JSON.stringify(rows.map((row) => row.attemptId))
    ).rows;
    const matchedIds = {
      customer: new Set<string>(),
      attempt: new Set<string>(),
      suppress: new Set<string>(),
    };
    for (const { kind, id } of matches) matchedIds[kind].add(id);

    const eligible: ArchiveAttempt[] = [];
    for (const row of rows) {
      if (
        matchedIds.customer.has(row.customerId) ||
        matchedIds.attempt.has(row.attemptId)
      )
        continue;
      eligible.push(
        matchedIds.suppress.has(row.attemptId)
          ? {
              ...row,
              leaderboardUsername: await quizPublicLeaderboardAlias(
                eventId,
                row.customerId
              ),
            }
          : row
      );
    }
    return eligible;
  }
}
