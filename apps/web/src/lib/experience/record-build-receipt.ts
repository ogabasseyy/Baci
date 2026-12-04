import type { ExperienceContext } from './authorization';
import type {
  ExperienceBuildDependencies,
  VerifierReceipt,
} from './local-build-supervisor-types';

export async function recordBuildReceipt(
  ctx: ExperienceContext,
  job: { id: string; attempt_nonce: string },
  deps: Pick<ExperienceBuildDependencies, 'recordVerifiedEvidence'>,
  receipt: Omit<VerifierReceipt, 'merchantId' | 'jobId' | 'attemptNonce'>,
  signal?: AbortSignal
) {
  const { workerBuildDigest, ...details } = receipt;
  await deps.recordVerifiedEvidence(
    {
      merchantId: ctx.merchantId,
      jobId: job.id,
      attemptNonce: job.attempt_nonce,
      ...details,
      ...(workerBuildDigest === undefined ? {} : { workerBuildDigest }),
    },
    ctx,
    ...(signal ? [signal] : [])
  );
}
