import type { ExperienceManifest } from '@baci/shared/experience';
import {
  type ExperienceContext,
  ownerRpcArgs,
} from '@/lib/experience/authorization';
import {
  canonicalManifest,
  digestBytes,
} from '@/lib/experience/manifest-digest';
// Only replay the immediately preceding revision. The locked RPC verifies the
// retry key and payload before its version guard rejects any fresh stale write.
export async function confirmMobileSave(
  ctx: ExperienceContext,
  head: { version: number; artifactId: string; baseDigest: string },
  manifest: ExperienceManifest,
  base: string,
  key: string
) {
  const digest = digestBytes(canonicalManifest(manifest));
  if (digest !== head.baseDigest) return false;
  const { data, error } = await ctx.supabase.rpc('experience_apply_source', {
    ...ownerRpcArgs(ctx),
    p_artifact: head.artifactId,
    p_base: base,
    p_expected: head.version - 1,
    p_retry: key,
    p_payload: digest,
  });
  return (
    !error &&
    data !== null &&
    typeof data === 'object' &&
    !Array.isArray(data) &&
    data.conflict === false &&
    data.version === head.version &&
    data.artifactId === head.artifactId
  );
}
