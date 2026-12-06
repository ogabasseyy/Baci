import { DurableObject } from 'cloudflare:workers';
import type { QuizControlStateSnapshot } from './contracts';

interface SourceNamespace {
  idFromName(name: string): DurableObjectId;
  get(
    id: DurableObjectId,
    options: { locationHint: 'weur' }
  ): { fetch(url: string, init?: RequestInit): Promise<Response> };
}
export interface ReplicaRead {
  eventId: string;
  kind: 'control' | 'standings' | 'positions';
  bucket?: string;
  version?: number;
  control?: QuizControlStateSnapshot;
}
interface Sources {
  LIVE_RANK_INDEX: SourceNamespace;
  EVENT_COORDINATOR: SourceNamespace;
}
function readSource(env: Sources, read: ReplicaRead) {
  const { eventId, kind, bucket, version, control } = read;
  if (kind === 'control') {
    const ns = env.EVENT_COORDINATOR;
    return ns
      .get(ns.idFromName(eventId), { locationHint: 'weur' })
      .fetch(
        `https://coord.internal/internal/control-state?eventId=${encodeURIComponent(eventId)}`
      );
  }
  const ns = env.LIVE_RANK_INDEX;
  return ns
    .get(ns.idFromName(eventId), { locationHint: 'weur' })
    .fetch(`https://rank.internal/internal/${kind}`, {
      method: 'POST',
      body: JSON.stringify({ eventId, bucket, version, control }),
    });
}

interface ReplicaResponse {
  body: string;
  status: number;
  contentType: string | null;
}

function responseFromReplica({ body, status, contentType }: ReplicaResponse) {
  return new Response(body, {
    status,
    headers: contentType ? { 'Content-Type': contentType } : undefined,
  });
}

// Each replica only retains its most recent successful response. Cold requests to
// the same replica/version await one source read; failures can retry immediately.
export class QuizReadReplicaDO extends DurableObject<Sources> {
  private pending = new Map<string, Promise<ReplicaResponse>>();
  private latest?: ReplicaResponse & { key: string; expires: number };
  async fetch(request: Request) {
    const read = (await request.json()) as ReplicaRead;
    const key = JSON.stringify([
      read.kind,
      read.eventId,
      read.bucket,
      read.version,
      read.control?.version,
      read.control?.privacyRevision,
      read.control?.updatedAtMs,
      read.control?.sourceConfirmedAtMs,
    ]);
    if (this.latest?.key === key && Date.now() < this.latest.expires)
      return responseFromReplica(this.latest);
    let work = this.pending.get(key);
    if (!work) {
      work = this.fill(key, read).finally(() => this.pending.delete(key));
      this.pending.set(key, work);
    }
    return responseFromReplica(await work);
  }
  private async fill(key: string, read: ReplicaRead) {
    const res = await readSource(this.env, read);
    const response = {
      body: await res.text(),
      status: res.status,
      contentType: res.headers.get('Content-Type'),
    };
    if (res.ok) this.latest = { ...response, key, expires: Date.now() + 1000 };
    return response;
  }
}
export function readViaReplica(
  env: Sources & { QUIZ_READ_REPLICA?: SourceNamespace },
  read: ReplicaRead
) {
  const ns = env.QUIZ_READ_REPLICA;
  if (!ns) return readSource(env, read);
  // Keep distinct UUID suffix lanes and send legacy suffixes to one extra lane.
  // Placement is independent of the original bucket key used for the source read.
  const lane =
    read.kind === 'positions'
      ? /^[a-f0-9]{3}$/.test(read.bucket ?? '')
        ? read.bucket
        : 'legacy'
      : (crypto.getRandomValues(new Uint8Array(1))[0] ?? 0) % 64;
  const id = ns.idFromName(JSON.stringify([read.eventId, read.kind, lane]));
  return ns
    .get(id, { locationHint: 'weur' })
    .fetch('https://replica.internal/read', {
      method: 'POST',
      body: JSON.stringify(read),
    });
}
