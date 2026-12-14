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
      'artifact_id,version,experience_artifacts(source_digest,entry:manifest->>entry,routes:manifest->routes)'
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
    .select('id,status')
    .eq('merchant_id', merchantId)
    .eq('artifact_id', artifactId)
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (latest.error) throw Error('UNAVAILABLE');
  const job = latest.data ? latestDraftJob.parse(latest.data) : null;
  let buildId: string | null = null;
  if (job?.status === 'finalized') {
    const build = await supabase
      .from('experience_builds')
      .select('id')
      .eq('merchant_id', merchantId)
      .eq('job_id', job.id)
      .maybeSingle();
    if (build.error || !build.data) throw Error('UNAVAILABLE');
    buildId = draftBuildRef.parse(build.data).id;
  }
  return {
    artifactId,
    version,
    baseDigest: source.source_digest,
    entry: source.entry,
    routes: source.routes,
    latestJob: job ? { jobId: job.id, status: job.status, buildId } : null,
  };
}
