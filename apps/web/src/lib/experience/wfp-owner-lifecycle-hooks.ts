import type { SupabaseClient } from '@supabase/supabase-js';
import { experienceLifecyclePublicationBinding } from '@/schemas/experience-publication';
import type { OwnerEdgeLifecycleHooks } from './owner-lifecycle-runtime';
import type { ExperienceOwnerRuntime } from './owner-runtime';
import { extractVerifiedReleaseIdentity } from './verify-worker-release';
import { createInProcessMerchantQueue } from './wfp-distributed-merchant-lease';
import type { createWfpExperienceBroker } from './wfp-lifecycle-broker';
import type { WorkerReleaseArtifacts } from './worker-release-artifacts';

async function resolveAuthenticatedOwnerMerchant(
  client: SupabaseClient,
  merchantId?: string
) {
  const auth = await client.auth.getUser();
  if (auth.error || !auth.data.user?.id) throw new Error('UNAUTHORIZED');
  const actorUserId = auth.data.user.id;
  let query = client
    .from('merchants')
    .select('id, slug, user_id, custom_storefront_edge_enabled')
    .eq('user_id', actorUserId);
  if (merchantId) query = query.eq('id', merchantId);
  const res = await query.maybeSingle();
  const row = res.data as Record<string, unknown> | null | undefined;
  if (
    res.error ||
    typeof row?.id !== 'string' ||
    typeof row?.slug !== 'string' ||
    !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(row.slug)
  ) {
    throw new Error('NOT_FOUND');
  }
  return {
    actorUserId,
    merchantId: row.id,
    merchantSlug: row.slug,
    edgeEnabled: row.custom_storefront_edge_enabled === true,
  };
}

function parseJsonSafe(
  bytes: Uint8Array | null
): Record<string, unknown> | null {
  if (!bytes) return null;
  try {
    return JSON.parse(new TextDecoder().decode(bytes)) as Record<
      string,
      unknown
    >;
  } catch {
    return null;
  }
}

function decodeByteaColumn(raw: unknown): Uint8Array {
  if (raw instanceof Uint8Array) return raw;
  if (typeof raw === 'string') {
    const hex = raw.startsWith('\\x') ? raw.slice(2) : raw;
    return new Uint8Array(Buffer.from(hex, 'hex'));
  }
  throw new Error('WFP_INVALID_DECLARED_ASSET_BYTES');
}

async function isCurrentPublishedBuildHead(
  client: SupabaseClient,
  merchantId: string,
  expectedBuildId: string
): Promise<boolean> {
  const res = await client
    .from('experience_published_heads')
    .select('build_id, publication_revision')
    .eq('merchant_id', merchantId)
    .maybeSingle();
  if (res.error) throw new Error('WFP_PUBLISHED_HEAD_LOOKUP_FAILED');
  const row = res.data as { build_id?: unknown } | null | undefined;
  return Boolean(row && row.build_id === expectedBuildId);
}

async function loadOwnedWorkerReleaseWithAssets(
  client: SupabaseClient,
  workerArtifacts: WorkerReleaseArtifacts,
  merchantId: string,
  buildId: string
) {
  const buildRes = await client
    .from('experience_builds')
    .select('id, job_id, build_digest')
    .eq('merchant_id', merchantId)
    .eq('id', buildId)
    .maybeSingle();
  const bRow = buildRes.data as
    | { job_id?: unknown; build_digest?: unknown }
    | null
    | undefined;
  if (
    buildRes.error ||
    !bRow ||
    typeof bRow.job_id !== 'string' ||
    typeof bRow.build_digest !== 'string'
  )
    throw new Error('NOT_FOUND');
  const jobRes = await client
    .from('experience_jobs')
    .select('id, source_digest')
    .eq('merchant_id', merchantId)
    .eq('id', bRow.job_id)
    .maybeSingle();
  const jRow = jobRes.data as { source_digest?: unknown } | null | undefined;
  if (jobRes.error || !jRow || typeof jRow.source_digest !== 'string')
    throw new Error('NOT_FOUND');
  const release = workerArtifacts.read({
    merchantId,
    buildId,
    buildDigest: bRow.build_digest,
    sourceDigest: jRow.source_digest,
  });
  const neededIds = Object.keys(
    extractVerifiedReleaseIdentity(release)?.assetHashes ?? {}
  );
  if (neededIds.length === 0) return { release, declaredAssets: [] as const };
  const assetsRes = await client
    .from('experience_assets')
    .select('asset_id, mime, bytes')
    .eq('merchant_id', merchantId)
    .in('asset_id', neededIds);
  if (assetsRes.error || !Array.isArray(assetsRes.data))
    throw new Error('WFP_DECLARED_ASSETS_LOAD_FAILED');
  const declaredAssets = (
    assetsRes.data as { asset_id: string; mime: string; bytes: unknown }[]
  ).map((a) => ({
    assetId: a.asset_id,
    contentType: a.mime,
    bytes: decodeByteaColumn(a.bytes),
  }));
  return { release, declaredAssets };
}

/** Adapts `createWfpExperienceBroker` to `ExperienceOwnerRuntime` under normal owner RLS with per-merchant serialization and published-head fencing. */
export function createWfpOwnerLifecycleIntegration(options: {
  broker: ReturnType<typeof createWfpExperienceBroker>;
  workerArtifacts: WorkerReleaseArtifacts;
  baseCreatePreviewLaunch: ExperienceOwnerRuntime['createPreviewLaunch'];
  getR2Object?: (key: string) => Promise<Uint8Array | null>;
}): {
  createPreviewLaunch: ExperienceOwnerRuntime['createPreviewLaunch'];
  edgeLifecycle: OwnerEdgeLifecycleHooks;
} {
  const runSerializedForMerchant = createInProcessMerchantQueue();

  return {
    async createPreviewLaunch(ctx, input) {
      const owner = await resolveAuthenticatedOwnerMerchant(
        ctx.supabase,
        ctx.merchantId
      );
      const { baseLaunch, preview } = await runSerializedForMerchant(
        owner.merchantId,
        async () => {
          const base = await options.baseCreatePreviewLaunch(ctx, input);
          const { release, declaredAssets } =
            await loadOwnedWorkerReleaseWithAssets(
              ctx.supabase,
              options.workerArtifacts,
              owner.merchantId,
              input.buildId
            );
          const deployed = await options.broker.deployPreviewBuild({
            actorUserId: owner.actorUserId,
            merchantId: owner.merchantId,
            merchantSlug: owner.merchantSlug,
            release,
            declaredAssets,
            supabase: ctx.supabase,
          });
          return { baseLaunch: base, preview: deployed };
        }
      );
      return {
        ...(baseLaunch && typeof baseLaunch === 'object'
          ? (baseLaunch as Record<string, unknown>)
          : {}),
        wfpPreviewOrigin: preview.previewOrigin,
        wfpBuildDigest: preview.buildDigest,
      };
    },
    edgeLifecycle: {
      async onConfirmedPublication(client, binding) {
        const parsed = experienceLifecyclePublicationBinding.parse(binding);
        const owner = await resolveAuthenticatedOwnerMerchant(
          client,
          parsed.merchantId
        );
        await runSerializedForMerchant(owner.merchantId, async () => {
          if (
            !(await isCurrentPublishedBuildHead(
              client,
              owner.merchantId,
              parsed.buildId
            ))
          )
            return;
          const { release, declaredAssets } =
            await loadOwnedWorkerReleaseWithAssets(
              client,
              options.workerArtifacts,
              owner.merchantId,
              parsed.buildId
            );
          const verifyHeadAndNotConverged = async () => {
            if (
              !(await isCurrentPublishedBuildHead(
                client,
                owner.merchantId,
                parsed.buildId
              ))
            )
              return false;
            if (binding.status === 'live' && options.getR2Object) {
              const cur = parseJsonSafe(
                await options.getR2Object(
                  `routing/slugs/${owner.merchantSlug}.json`
                )
              );
              const latest = await resolveAuthenticatedOwnerMerchant(
                client,
                owner.merchantId
              );
              if (
                latest.edgeEnabled &&
                cur?.merchantId === owner.merchantId &&
                cur?.buildDigest === release.buildDigest
              )
                return false;
            }
            return true;
          };
          try {
            await options.broker.promoteConfirmedRelease({
              action: parsed.action,
              actorUserId: owner.actorUserId,
              merchantId: owner.merchantId,
              merchantSlug: owner.merchantSlug,
              release,
              declaredAssets,
              verifyPromotionFence: verifyHeadAndNotConverged,
              supabase: client,
            });
          } catch (err) {
            if (
              err instanceof Error &&
              err.message === 'WFP_PROMOTION_SUPERSEDED'
            )
              return;
            throw err;
          }
        });
      },
      async onConfirmedModeExit(client, binding) {
        const owner = await resolveAuthenticatedOwnerMerchant(
          client,
          typeof binding.merchantId === 'string'
            ? binding.merchantId
            : undefined
        );
        await runSerializedForMerchant(owner.merchantId, async () => {
          if (
            binding.status === 'legacy' &&
            !owner.edgeEnabled &&
            options.getR2Object
          ) {
            const [slugObj, routeRecon] = await Promise.all([
              options.getR2Object(`routing/slugs/${owner.merchantSlug}.json`),
              options.getR2Object(
                `reconciliation/unpublish-routes/${owner.merchantId.toLowerCase()}/${owner.merchantSlug}.json`
              ),
            ]);
            const parsedSlug = parseJsonSafe(slugObj);
            const hasActiveSlug =
              slugObj !== null && parsedSlug?.tombstone !== true;
            if (!hasActiveSlug && !routeRecon) return;
          }
          await options.broker.unpublishProductionRelease({
            actorUserId: owner.actorUserId,
            merchantId: owner.merchantId,
            merchantSlug: owner.merchantSlug,
            supabase: client,
          });
        });
      },
    },
  };
}
