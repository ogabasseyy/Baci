import {
  draftBuildRef,
  experienceHeadSummary,
  latestDraftJob,
} from '@/schemas/experience-current-draft';
import type { ExperienceContext } from './authorization';

// The dispatcher has already checked the current owner and read grant. Never
// infer the current revision from a recent upload, preview or published head.
export async function currentDraft(ctx: ExperienceContext) {
  const { supabase, merchantId } = ctx;
  const head = await supabase
    .from('experience_source_heads')
    .select(
      'artifact_id,version,experience_artifacts(source_digest,entry:manifest->>entry,routes:manifest->routes,capabilities:manifest->capabilities,packages:manifest->packages)'
    )
    .eq('merchant_id', merchantId)
    .maybeSingle();
  if (head.error) throw Error('UNAVAILABLE');
  if (!head.data) return null;
  const parsed = experienceHeadSummary.safeParse(head.data);
  if (!parsed.success) throw Error('UNAVAILABLE');
  const {
    artifact_id: artifactId,
    version,
    experience_artifacts: source,
  } = parsed.data;
  const latest = await supabase
    .from('experience_jobs')
    .select('id,status,created_at')
    .eq('merchant_id', merchantId)
    .eq('artifact_id', artifactId)
    .order('created_at', { ascending: false })
    .limit(2);
  // Job hints are optional. An invalid hint must never hide a valid source head
  // or cause an older build to be substituted for the latest one.
  if (latest.error) throw Error('UNAVAILABLE');
  // Equal timestamps cannot be ordered by a random job UUID.
  const [first, second] = latest.data ?? [];
  const job =
    first?.created_at && first.created_at !== second?.created_at
      ? latestDraftJob.safeParse(first).data
      : undefined;
  let buildId: string | null = null;
  if (job?.status === 'finalized') {
    const build = await supabase
      .from('experience_builds')
      .select('id')
      .eq('merchant_id', merchantId)
      .eq('job_id', job.id)
      .maybeSingle();
    if (build.error) throw Error('UNAVAILABLE');
    buildId = draftBuildRef.safeParse(build.data).data?.id ?? null;
  }
  return {
    artifactId,
    version,
    baseDigest: source.source_digest,
    entry: source.entry,
    routes: source.routes,
    ...(source.capabilities ? { capabilities: source.capabilities } : {}),
    ...(source.packages ? { packages: source.packages } : {}),
    latestJob: job ? { jobId: job.id, status: job.status, buildId } : null,
  };
}
