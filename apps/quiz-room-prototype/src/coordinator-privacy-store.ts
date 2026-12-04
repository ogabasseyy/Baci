import type { QuizControlStateSnapshot } from './contracts';
import { createEmptyControlState } from './control-state';
import type { RoomStorageBackend } from './sqlite-adapter';

export interface CoordinatorPrivacyOverlay {
  suppressedAttemptIds: string[];
  deletedCustomerIds: string[];
  archiveModeration?: {
    blockedAttemptIds: string[];
    blockedCustomerIds: string[];
  };
  publishedEvents: Record<
    string,
    QuizControlStateSnapshot['publishedEvents'][string]
  >;
  updatedAtMs: number;
  revision: number;
}

function mergeArchiveModeration(
  previous: CoordinatorPrivacyOverlay['archiveModeration'],
  attemptIds?: readonly string[],
  customerIds?: readonly string[]
): CoordinatorPrivacyOverlay['archiveModeration'] {
  if (!attemptIds && !customerIds) return previous;
  return {
    blockedAttemptIds: [
      ...new Set([
        ...(previous?.blockedAttemptIds ?? []),
        ...(attemptIds ?? []),
      ]),
    ],
    blockedCustomerIds: [
      ...new Set([
        ...(previous?.blockedCustomerIds ?? []),
        ...(customerIds ?? []),
      ]),
    ],
  };
}

type PrivacyOverlayRow = {
  event_id: string;
  overlay_json: string;
  expires_at_ms: number;
};

export class CoordinatorPrivacyStore {
  private readonly storage: RoomStorageBackend;

  constructor(storage: RoomStorageBackend) {
    this.storage = storage;
  }

  private ensureTable(): void {
    this.storage.exec(`
      CREATE TABLE IF NOT EXISTS coordinator_privacy_overlay (
        event_id TEXT PRIMARY KEY,
        overlay_json TEXT NOT NULL,
        expires_at_ms INTEGER NOT NULL
      )
    `);
  }

  getOverlay(eventId: string): CoordinatorPrivacyOverlay | null {
    this.ensureTable();
    const row = this.storage.exec<{ overlay_json: string }>(
      'SELECT overlay_json FROM coordinator_privacy_overlay WHERE event_id = ?',
      eventId
    ).rows[0];
    return row
      ? (JSON.parse(row.overlay_json) as CoordinatorPrivacyOverlay)
      : null;
  }

  applyOverlay(
    eventId: string,
    authoritative: QuizControlStateSnapshot | null
  ): QuizControlStateSnapshot | null {
    const overlay = this.getOverlay(eventId);
    if (!overlay) return authoritative;
    const base =
      authoritative ?? createEmptyControlState(overlay.updatedAtMs, 0);
    return {
      ...base,
      privacyRevision: overlay.revision,
      ...(overlay.archiveModeration && {
        archiveModeration: {
          eventId,
          revision: overlay.revision,
          ...overlay.archiveModeration,
        },
      }),
      suppressedAttemptIds: Array.from(
        new Set([...base.suppressedAttemptIds, ...overlay.suppressedAttemptIds])
      ),
      deletedCustomerIds: Array.from(
        new Set([...base.deletedCustomerIds, ...overlay.deletedCustomerIds])
      ),
      publishedEvents: {
        ...base.publishedEvents,
        ...overlay.publishedEvents,
      },
    };
  }

  mergePrivacyState(params: {
    eventId: string;
    authoritative: QuizControlStateSnapshot | null;
    suppressedAttemptIds: readonly string[];
    deletedCustomerIds: readonly string[];
    archiveBlockedAttemptIds?: readonly string[];
    archiveBlockedCustomerIds?: readonly string[];
    updatedAtMs: number;
    mode?: 'append' | 'replace';
    retentionExpiresAtMs?: number;
    publishedStatus?: 'completed' | 'cancelled';
    publishedAtMs?: number;
    publicationVersion?: string;
  }): QuizControlStateSnapshot {
    const mode = params.mode ?? 'append';
    const retentionExpiresAtMs =
      params.retentionExpiresAtMs ??
      params.updatedAtMs + 7 * 24 * 60 * 60 * 1000;

    return this.storage.transactionSync(() => {
      this.ensureTable();
      const existing = this.getOverlay(params.eventId);
      const prevSuppressed = existing?.suppressedAttemptIds ?? [];
      const prevDeleted = existing?.deletedCustomerIds ?? [];
      const prevPublished = existing?.publishedEvents ?? {};

      const nextSuppressed =
        mode === 'replace'
          ? Array.from(new Set(params.suppressedAttemptIds))
          : Array.from(
              new Set([...prevSuppressed, ...params.suppressedAttemptIds])
            );
      const nextDeleted =
        mode === 'replace'
          ? Array.from(new Set(params.deletedCustomerIds))
          : Array.from(new Set([...prevDeleted, ...params.deletedCustomerIds]));
      const priorPublication = prevPublished[params.eventId];
      const publicationVersion =
        params.publicationVersion ?? priorPublication?.publicationVersion;
      const nextPublished = params.publishedStatus
        ? {
            ...prevPublished,
            [params.eventId]: {
              publishedAtMs:
                params.publishedAtMs ??
                priorPublication?.publishedAtMs ??
                params.updatedAtMs,
              // Only origin refreshes can lift an origin regulatory hold.
              eventStatus:
                params.publicationVersion &&
                priorPublication?.eventStatus === 'cancelled'
                  ? 'cancelled'
                  : params.publishedStatus,
              ...(publicationVersion && { publicationVersion }),
            },
          }
        : prevPublished;

      const nextOverlay: CoordinatorPrivacyOverlay = {
        suppressedAttemptIds: nextSuppressed,
        deletedCustomerIds: nextDeleted,
        archiveModeration: mergeArchiveModeration(
          existing?.archiveModeration,
          params.archiveBlockedAttemptIds,
          params.archiveBlockedCustomerIds
        ),
        publishedEvents: nextPublished,
        updatedAtMs: Math.max(existing?.updatedAtMs ?? 0, params.updatedAtMs),
        revision: (existing?.revision ?? 0) + 1,
      };
      this.storage.exec(
        `INSERT INTO coordinator_privacy_overlay (event_id, overlay_json, expires_at_ms)
         VALUES (?, ?, ?)
         ON CONFLICT(event_id) DO UPDATE SET
           overlay_json = excluded.overlay_json,
           expires_at_ms = excluded.expires_at_ms`,
        params.eventId,
        JSON.stringify(nextOverlay),
        retentionExpiresAtMs
      );
      return (
        this.applyOverlay(params.eventId, params.authoritative) ??
        createEmptyControlState(params.updatedAtMs, 0)
      );
    });
  }

  purgeExpiredPrivacyState(nowMs = Date.now()): {
    purgedEventIds: string[];
    nextExpiryMs: number | null;
  } {
    this.ensureTable();
    const rows = this.storage.exec<PrivacyOverlayRow>(
      'SELECT event_id, overlay_json, expires_at_ms FROM coordinator_privacy_overlay'
    ).rows;
    const purgedEventIds: string[] = [];
    let nextExpiryMs: number | null = null;
    for (const row of rows) {
      if (nowMs >= row.expires_at_ms) {
        const parsed = JSON.parse(
          row.overlay_json
        ) as CoordinatorPrivacyOverlay;
        const cleared: CoordinatorPrivacyOverlay = {
          ...parsed,
          suppressedAttemptIds: [],
          deletedCustomerIds: [],
          archiveModeration: parsed.archiveModeration && {
            blockedAttemptIds: [],
            blockedCustomerIds: [],
          },
          updatedAtMs: Math.max(parsed.updatedAtMs, nowMs),
          revision: parsed.revision + 1,
        };
        this.storage.exec(
          `UPDATE coordinator_privacy_overlay SET overlay_json = ?, expires_at_ms = ? WHERE event_id = ?`,
          JSON.stringify(cleared),
          Number.MAX_SAFE_INTEGER,
          row.event_id
        );
        purgedEventIds.push(row.event_id);
      } else if (
        row.expires_at_ms < Number.MAX_SAFE_INTEGER &&
        (nextExpiryMs === null || row.expires_at_ms < nextExpiryMs)
      ) {
        nextExpiryMs = row.expires_at_ms;
      }
    }
    return { purgedEventIds, nextExpiryMs };
  }
}
