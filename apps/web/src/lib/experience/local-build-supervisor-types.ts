import type {
  ExperienceManifest,
  PublicBootstrap,
} from '@baci/shared/experience';
import type { runLocalQualification } from '../../../tools/experience-runner/local-oci-executor';
import type { LocalPrerenderArtifacts } from '../../../tools/experience-runner/prerender-artifacts';
import type { TransientOutputStore } from '../../../tools/experience-runner/transient-output-store';
import type { ExperienceContext, OwnerRequestContext } from './authorization';
import type { BuildPerformanceDependencies } from './build-performance-types';
import type { WorkerCompilerSettings } from './compile-worker-release-step';

export interface VerifierReceipt {
  merchantId: string;
  jobId: string;
  attemptNonce: string;
  buildDigest: string;
  receiptDigest: string;
  hostOrigin: string;
  workerBuildDigest?: string;
}

export type ExperienceBuildDependencies = {
  profile?: 'production';
  previewOrigin?: string;
  prerenderArtifacts?: LocalPrerenderArtifacts;
  workerCompiler?: WorkerCompilerSettings;
  key: Uint8Array;
  toolchainDigest: string;
  hostOrigin: string;
  transient: TransientOutputStore;
  recordVerifiedEvidence: (
    receipt: VerifierReceipt,
    ctx: ExperienceContext,
    signal?: AbortSignal
  ) => Promise<void>;
  bootstrap:
    | PublicBootstrap
    | ((
        ctx: OwnerRequestContext,
        manifest: ExperienceManifest
      ) => Promise<PublicBootstrap>);
  execute?: typeof runLocalQualification;
  executePilot?(
    kind: Parameters<typeof runLocalQualification>[0],
    payload: unknown,
    signal: AbortSignal
  ): ReturnType<typeof runLocalQualification>;
} & BuildPerformanceDependencies;
