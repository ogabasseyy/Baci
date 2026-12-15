import type {
  ExperienceManifest,
  PublicBootstrap,
} from '@baci/shared/experience';
import type { OfflineAsset } from '../../tools/experience-runner/materialize-assets';
export type CheckpointBInput = {
  engine: 'chromium' | 'firefox' | 'webkit';
  width: number;
  bundle: { javascript: string; css: string; digest: string };
  manifest: ExperienceManifest;
  bootstrap: PublicBootstrap;
  verificationOnly?: boolean;
  secondHostOrigin?: string;
  pairWidths?: boolean;
  semanticCapture?: boolean;
  reducedMotion?: boolean;
  locale?: string;
  hostOrigin?: string;
  assets?: OfflineAsset[];
};
