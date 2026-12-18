import { createHash, randomUUID } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { BuilderIdentity } from '../../src/lib/builder-connector/types';
import { canonicalManifest } from '../../src/lib/experience/manifest-digest';
import { parseExperienceManifest } from '../../src/schemas/experience-manifest';

export const MERCHANT_A_ID = '11111111-1111-4111-8111-111111111111';
export const MERCHANT_B_ID = '22222222-2222-4222-8222-222222222222';
export const ACTOR_A_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
export const ACTOR_B_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
export const CONNECTION_A_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
export const CONNECTION_B_ID = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
export const PRODUCT_ORBIT_ID = '33333333-3333-4333-8333-333333333333';
export const VARIANT_SILVER_ID = '44444444-4444-4444-8444-444444444444';
export const VARIANT_OBSIDIAN_ID = '55555555-5555-4555-8555-555555555555';
export const SECRET_COST_PRICE = 610000;

export const sha256 = (value: string | Uint8Array): string =>
  createHash('sha256').update(value).digest('hex');
interface StoredChunk {
  byte_offset: number;
  bytes: string;
  digest: string;
  raw: Buffer;
}
interface StoredUpload {
  id: string;
  merchantId: string;
  expiresAt: string;
  manifestMeta: {
    manifest: Record<string, unknown>;
    files: Array<{ path: string; bytes: number; digest: string }>;
  };
  chunks: Map<string, StoredChunk[]>;
  finalizedArtifactId: string | null;
}
interface ArtifactRow {
  id: string;
  merchant_id: string;
  source_digest: string;
  manifest: unknown;
}
interface JobRow {
  id: string;
  merchant_id: string;
  artifact_id: string;
  source_digest: string;
  attempt_nonce: string;
  status: string;
  expires_at: string;
}
interface BuildRow {
  id: string;
  merchant_id: string;
  job_id: string;
  build_digest: string;
  host_origin: string;
}
const AUTH_RPCS = new Set(
  'experience_require_owner|experience_authorize_publish|experience_authorize_read|experience_preview_binding_active'.split(
    '|'
  )
);
const ok = <T>(data: T) => Promise.resolve({ data, error: null });
export function createPortableRlsExperienceStore() {
  const merchants = new Map([
    [
      MERCHANT_A_ID,
      { id: MERCHANT_A_ID, user_id: ACTOR_A_ID, slug: 'orbit-gadgets' },
    ],
    [
      MERCHANT_B_ID,
      { id: MERCHANT_B_ID, user_id: ACTOR_B_ID, slug: 'rival-store' },
    ],
  ]);
  const uploads = new Map<string, StoredUpload>();
  const artifacts = new Map<string, ArtifactRow>();
  const sourceFiles = new Map<string, string>();
  const sourceHeads = new Map<
    string,
    { artifactId: string; version: number }
  >();
  const jobs = new Map<string, JobRow>();
  const builds = new Map<string, BuildRow>();
  function clientFor(identity: BuilderIdentity): SupabaseClient {
    const owned = new Set(
      [...merchants.values()]
        .filter((m) => m.user_id === identity.actorUserId)
        .map((m) => m.id)
    );
    const assertOwner = (mId: string) => {
      if (!owned.has(mId) || !identity.allowedMerchantIds.includes(mId))
        throw new Error('NOT_FOUND');
    };

    const queryBuilder = (table: string) => {
      const eqMap = new Map<string, unknown>();
      let gtOffset = -1;
      const builder = {
        select: () => builder,
        eq: (col: string, val: unknown) => {
          eqMap.set(col, val);
          return builder;
        },
        gt: (_col: string, val: number) => {
          gtOffset = val;
          return builder;
        },
        order: () => builder,
        limit: (max: number) => {
          if (table !== 'experience_chunks') return ok([]);
          const merchantId = String(eqMap.get('merchant_id') ?? '');
          const up = uploads.get(String(eqMap.get('upload_id') ?? ''));
          if (!up || up.merchantId !== merchantId || !owned.has(merchantId)) {
            return ok([]);
          }
          const list = (up.chunks.get(String(eqMap.get('path') ?? '')) ?? [])
            .filter((c) => c.byte_offset > gtOffset)
            .sort((a, b) => a.byte_offset - b.byte_offset)
            .slice(0, max)
            .map(({ byte_offset, bytes, digest }) => ({
              byte_offset,
              bytes,
              digest,
            }));
          return ok(list);
        },
        maybeSingle: () => {
          const merchantId = String(eqMap.get('merchant_id') ?? '');
          if (table === 'merchants') {
            const id = String(eqMap.get('id') ?? '');
            const row = merchants.get(id);
            if (!row || !owned.has(id)) return ok(null);
            if (eqMap.has('user_id') && eqMap.get('user_id') !== row.user_id) {
              return ok(null);
            }
            return ok(row);
          }
          if (!owned.has(merchantId)) return ok(null);
          if (table === 'experience_uploads') {
            const up = uploads.get(String(eqMap.get('id') ?? ''));
            if (!up || up.merchantId !== merchantId) return ok(null);
            return ok({
              manifest: up.manifestMeta,
              expires_at: up.expiresAt,
              finalized_artifact_id: up.finalizedArtifactId,
            });
          }
          if (table === 'experience_artifacts') {
            const found = [...artifacts.values()].find(
              (a) =>
                a.merchant_id === merchantId &&
                (!eqMap.has('id') || a.id === eqMap.get('id')) &&
                (!eqMap.has('source_digest') ||
                  a.source_digest === eqMap.get('source_digest'))
            );
            return ok(found ?? null);
          }
          if (table === 'experience_source_files') {
            const content = sourceFiles.get(
              `${merchantId}:${eqMap.get('artifact_id')}:${eqMap.get('path')}`
            );
            return ok(content === undefined ? null : { content });
          }
          if (table === 'experience_jobs') {
            const job = jobs.get(String(eqMap.get('id') ?? ''));
            return ok(job?.merchant_id === merchantId ? job : null);
          }
          if (table === 'experience_builds') {
            const build = builds.get(String(eqMap.get('id') ?? ''));
            return ok(build?.merchant_id === merchantId ? build : null);
          }
          return ok(null);
        },
      };
      return builder;
    };

    const rpc = (name: string, args: Record<string, unknown>) => {
      try {
        if (name === 'experience_preview_binding_active') return ok(true);
        const merchantId = String(args.p_merchant ?? '');
        assertOwner(merchantId);
        if (AUTH_RPCS.has(name)) return ok(true);
        if (name === 'experience_create_preview_binding')
          return ok(randomUUID());
        if (name === 'experience_begin_upload') {
          const id = randomUUID();
          uploads.set(id, {
            id,
            merchantId,
            expiresAt: new Date(Date.now() + 600_000).toISOString(),
            manifestMeta: args.p_manifest as StoredUpload['manifestMeta'],
            chunks: new Map(),
            finalizedArtifactId: null,
          });
          return ok(id);
        }
        if (name === 'experience_write_chunk') {
          const up = uploads.get(String(args.p_upload));
          if (!up || up.merchantId !== merchantId) throw new Error('NOT_FOUND');
          const pathKey = String(args.p_path);
          const hex = String(args.p_bytes);
          const raw = Buffer.from(hex, 'hex');
          const list = up.chunks.get(pathKey) ?? [];
          list.push({
            byte_offset: Number(args.p_offset),
            bytes: `\\x${hex}`,
            digest: String(args.p_digest),
            raw,
          });
          up.chunks.set(pathKey, list);
          return ok(raw.byteLength);
        }
        if (name === 'experience_finalize_upload') {
          const up = uploads.get(String(args.p_upload));
          if (!up || up.merchantId !== merchantId) throw new Error('NOT_FOUND');
          const files = [...up.manifestMeta.files]
            .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
            .map((meta) => {
              const chunks = (up.chunks.get(meta.path) ?? []).sort(
                (a, b) => a.byte_offset - b.byte_offset
              );
              return {
                path: meta.path,
                content: Buffer.concat(chunks.map((c) => c.raw)).toString(
                  'utf8'
                ),
              };
            });
          const fullManifest = parseExperienceManifest({
            ...up.manifestMeta.manifest,
            files,
          });
          const digest = sha256(canonicalManifest(fullManifest));
          if (digest !== args.p_digest) throw new Error('INVALID_REQUEST');
          const artifactId = randomUUID();
          artifacts.set(artifactId, {
            id: artifactId,
            merchant_id: merchantId,
            source_digest: digest,
            manifest: fullManifest,
          });
          for (const f of files) {
            sourceFiles.set(`${merchantId}:${artifactId}:${f.path}`, f.content);
          }
          up.finalizedArtifactId = artifactId;
          return ok(artifactId);
        }
        if (name === 'experience_apply_source') {
          const artifactId = String(args.p_artifact);
          const current = sourceHeads.get(merchantId);
          const currentVersion = current?.version ?? 0;
          if (Number(args.p_expected) !== currentVersion) {
            return ok({
              artifactId: current?.artifactId ?? '',
              version: currentVersion,
              conflict: true,
            });
          }
          const nextVersion = currentVersion + 1;
          sourceHeads.set(merchantId, { artifactId, version: nextVersion });
          return ok({ artifactId, version: nextVersion, conflict: false });
        }
        if (name === 'experience_queue_build') {
          const artifact = artifacts.get(String(args.p_artifact));
          if (!artifact || artifact.merchant_id !== merchantId)
            throw new Error('NOT_FOUND');
          const jobId = randomUUID();
          jobs.set(jobId, {
            id: jobId,
            merchant_id: merchantId,
            artifact_id: artifact.id,
            source_digest: artifact.source_digest,
            attempt_nonce: randomUUID(),
            status: 'queued',
            expires_at: new Date(Date.now() + 600_000).toISOString(),
          });
          return ok(jobId);
        }
        return Promise.resolve({
          data: null,
          error: new Error(`Unsupported RPC: ${name}`),
        });
      } catch (error) {
        return Promise.resolve({
          data: null,
          error: error instanceof Error ? error : new Error('RPC_FAILED'),
        });
      }
    };
    return {
      auth: { getUser: () => ok({ user: { id: identity.actorUserId } }) },
      from: queryBuilder,
      rpc,
    } as unknown as SupabaseClient;
  }
  return { artifacts, builds, clientFor, jobs };
}
