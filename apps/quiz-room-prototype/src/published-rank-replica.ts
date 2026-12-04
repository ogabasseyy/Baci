import { DurableObject } from 'cloudflare:workers';
import {
  rankReplicaQuerySchema,
  rankReplicaRenewSchema,
  rankReplicaStageSchema,
} from './schemas/published-rank-replica';
import {
  type CloudflareDoStorageLike,
  CloudflareSqlStorageAdapter,
} from './sqlite-adapter';

export const PUBLISHED_RANK_PAYLOAD_BYTES = 1024 * 1024;
export const PUBLISHED_RANK_PRIOR_RETENTION_MS = 60_000;
export const PUBLISHED_RANK_LANE_IDLE_MS = 24 * 60 * 60 * 1000;

const MANIFEST_KEY = 'manifest';
const encoder = new TextEncoder();

function error(status: number, message: string) {
  return Response.json({ error: message }, { status });
}

export class PublishedRankReplicaDO extends DurableObject<unknown> {
  private readonly storage: CloudflareSqlStorageAdapter;

  constructor(ctx: DurableObjectState, env: unknown) {
    super(ctx, env);
    this.storage = new CloudflareSqlStorageAdapter(
      ctx.storage as unknown as CloudflareDoStorageLike
    );
    this.storage.exec(`CREATE TABLE IF NOT EXISTS published_rank_parts (
      event_id TEXT NOT NULL,
      part_key TEXT NOT NULL,
      version INTEGER NOT NULL,
      payload TEXT NOT NULL,
      expires_at INTEGER,
      PRIMARY KEY (event_id, part_key, version)
    ) WITHOUT ROWID`);
    this.storage.exec(`CREATE TABLE IF NOT EXISTS published_rank_events (
      event_id TEXT NOT NULL PRIMARY KEY,
      expires_at INTEGER NOT NULL
    ) WITHOUT ROWID`);
    this.storage.exec(`CREATE INDEX IF NOT EXISTS published_rank_parts_expiration
      ON published_rank_parts (expires_at) WHERE expires_at IS NOT NULL`);
  }

  fetch(request: Request): Response | Promise<Response> {
    const url = new URL(request.url);
    if (request.method === 'POST' && url.pathname === '/internal/stage') {
      return this.stage(request);
    }
    if (request.method === 'POST' && url.pathname === '/internal/renew') {
      return this.renew(request);
    }
    const latest = url.pathname === '/internal/latest';
    if (
      request.method !== 'GET' ||
      (!latest && url.pathname !== '/internal/part')
    ) {
      return error(404, 'Published rank part not found');
    }

    const rawVersion = url.searchParams.get('version');
    const parsed = rankReplicaQuerySchema.safeParse({
      eventId: url.searchParams.get('eventId'),
      key: latest ? MANIFEST_KEY : url.searchParams.get('key'),
      latest,
      version:
        rawVersion && /^\d+$/.test(rawVersion) ? Number(rawVersion) : undefined,
    });
    if (!parsed.success) return error(400, 'Invalid published rank part query');
    const { eventId, key } = parsed.data;

    const now = Date.now();
    const active = this.storage.exec(
      'SELECT 1 AS active FROM published_rank_events WHERE event_id = ? AND expires_at > ?',
      eventId,
      now
    ).rows[0];
    if (!active) return error(404, 'Published rank part not found');
    const part = parsed.data.latest
      ? this.storage.exec<{ payload: string }>(
          `SELECT payload FROM published_rank_parts
           WHERE event_id = ? AND part_key = ? ORDER BY version DESC LIMIT 1`,
          eventId,
          key
        ).rows[0]
      : this.storage.exec<{ payload: string }>(
          `SELECT payload FROM published_rank_parts
           WHERE event_id = ? AND part_key = ? AND version = ?
           AND (expires_at IS NULL OR expires_at > ?)`,
          eventId,
          key,
          parsed.data.version,
          now
        ).rows[0];
    if (!part) return error(404, 'Published rank part not found');
    return new Response(part.payload, {
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
    });
  }

  private async renew(request: Request): Promise<Response> {
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return error(400, 'Invalid published rank renewal JSON');
    }
    const parsed = rankReplicaRenewSchema.safeParse(body);
    if (!parsed.success) return error(400, 'Invalid published rank renewal');
    const { eventId } = parsed.data;

    const now = Date.now();
    const active = this.storage.exec<{ event_id: string }>(
      `UPDATE published_rank_events SET expires_at = ?
       WHERE event_id = ? AND expires_at > ? RETURNING event_id`,
      now + PUBLISHED_RANK_LANE_IDLE_MS,
      eventId,
      now
    ).rows[0];
    if (active) await this.schedulePurge();
    else if (
      this.storage.exec(
        'SELECT 1 FROM published_rank_events WHERE event_id=?',
        eventId
      ).rows.length
    )
      return error(409, 'Published rank lane expired');
    return Response.json({ ok: true });
  }

  private async stage(request: Request): Promise<Response> {
    const body = await request.text();
    if (
      encoder.encode(body).byteLength >
      6 * PUBLISHED_RANK_PAYLOAD_BYTES + 4096
    )
      return error(413, 'Published rank part is too large');

    let stage: unknown;
    try {
      stage = JSON.parse(body);
    } catch {
      return error(400, 'Invalid published rank part JSON');
    }
    const parsed = rankReplicaStageSchema.safeParse(stage);
    if (!parsed.success) return error(400, 'Invalid published rank part');
    const { eventId, key, version, payload } = parsed.data;
    if (encoder.encode(payload).byteLength > PUBLISHED_RANK_PAYLOAD_BYTES)
      return error(413, 'Published rank part is too large');

    try {
      JSON.parse(payload);
    } catch {
      return error(400, 'Invalid published rank payload JSON');
    }

    const now = Date.now();
    const result = this.storage.transactionSync(() => {
      this.purge(now);
      const existing = this.storage.exec<{ payload: string }>(
        'SELECT payload FROM published_rank_parts WHERE event_id = ? AND part_key = ? AND version = ?',
        eventId,
        key,
        version
      ).rows[0];
      if (existing) {
        if (existing.payload !== payload) return false;
        this.refreshLane(eventId, now);
        return true;
      }

      const [latest, predecessor] = this.storage.exec<{ version: number }>(
        `SELECT version FROM published_rank_parts
         WHERE event_id = ? AND part_key = ? ORDER BY version DESC LIMIT 2`,
        eventId,
        key
      ).rows;
      if (latest && latest.version > version) return false;
      // The writer stages only one generation ahead of the committed
      // manifests. The predecessor may remain live while that stage retries.
      if (predecessor) {
        this.storage.exec(
          'UPDATE published_rank_parts SET expires_at = ? WHERE event_id = ? AND part_key = ? AND version = ?',
          now + PUBLISHED_RANK_PRIOR_RETENTION_MS,
          eventId,
          key,
          predecessor.version
        );
      }
      this.storage.exec(
        'INSERT INTO published_rank_parts (event_id, part_key, version, payload) VALUES (?, ?, ?, ?)',
        eventId,
        key,
        version,
        payload
      );
      this.refreshLane(eventId, now);
      return true;
    });
    await this.schedulePurge();
    return result
      ? Response.json({ ok: true })
      : error(409, 'Published rank part revision conflicts with stored data');
  }

  private refreshLane(eventId: string, now: number) {
    this.storage.exec(
      `INSERT INTO published_rank_events VALUES (?, ?)
       ON CONFLICT(event_id) DO UPDATE SET expires_at = excluded.expires_at`,
      eventId,
      now + PUBLISHED_RANK_LANE_IDLE_MS
    );
  }

  private purge(now: number) {
    this.storage.exec(
      'DELETE FROM published_rank_parts WHERE expires_at <= ?',
      now
    );
    this.storage.exec(
      `DELETE FROM published_rank_parts WHERE event_id IN (
        SELECT event_id FROM published_rank_events WHERE expires_at <= ?
      )`,
      now
    );
    this.storage.exec(
      'DELETE FROM published_rank_events WHERE expires_at <= ?',
      now
    );
  }

  private async schedulePurge() {
    // Reconcile SQL deadlines after reading the current alarm so concurrent
    // writers cannot replace an earlier cleanup with a later one.
    const current = await this.ctx.storage.getAlarm();
    const next = this.storage.exec<{ deadline: number | null }>(
      `SELECT MIN(deadline) AS deadline FROM (
        SELECT MIN(expires_at) AS deadline FROM published_rank_parts WHERE expires_at IS NOT NULL
        UNION ALL
        SELECT MIN(expires_at) AS deadline FROM published_rank_events
      )`
    ).rows[0]?.deadline;
    if (next != null && (current === null || next < current)) {
      await this.ctx.storage.setAlarm(next);
    }
  }

  async alarm(): Promise<void> {
    this.storage.transactionSync(() => this.purge(Date.now()));
    await this.schedulePurge();
  }
}
