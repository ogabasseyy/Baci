import type { OtaPlatform, PublishPayload } from '../src/types';

export type OtaFetch = (
  input: string | URL | Request,
  init?: RequestInit
) => Promise<Response>;

export interface PublishCliOptions {
  channel: string;
  dryRun: boolean;
  rollback: boolean;
  toEmbedded: boolean;
  registerEmbedded: boolean;
  generatePatches: boolean;
  serverUrl: string;
  token: string;
  distDir?: string;
  configPath?: string;
  platform?: OtaPlatform;
  runtimeVersion?: string;
  sourceSha?: string;
  updateId?: string;
  expectedCurrentUpdateId?: string;
  idempotencyKey?: string;
  embeddedBundlePath?: string;
  embeddedUpdateId?: string;
  bsdiffBin?: string;
}

export type PatchGeneratorFn = (
  oldBytes: Uint8Array,
  newBytes: Uint8Array,
  options?: { maxPatchRatio?: number; bsdiffBin?: string }
) => Promise<{
  skipped: boolean;
  reason?: string;
  patchBytes?: Uint8Array;
  patchSize?: number;
  gzipTargetSize?: number;
}>;

export interface PackagedAssetUpload {
  r2Key: string;
  bytes: Uint8Array;
  contentType: string;
  sha256Hex: string;
}

export function inferAssetContentType(ext: string): string;
export function parseCliArgs(argv: string[]): PublishCliOptions;
export function packageExportDirectory(params: {
  distDir: string;
  platform: OtaPlatform;
  runtimeVersion: string;
  channel?: string;
  configPath?: string;
  sourceSha?: string;
  updateId?: string;
}): Promise<{
  payload: PublishPayload & {
    assets: NonNullable<PublishPayload['assets']>;
    extra: Record<string, unknown>;
  };
  uploads: PackagedAssetUpload[];
}>;
export function publishOta(
  options: {
    distDir: string;
    configPath?: string;
    platform: OtaPlatform;
    runtimeVersion: string;
    channel?: string;
    sourceSha?: string;
    updateId?: string;
    serverUrl: string;
    token: string;
    dryRun?: boolean;
    generatePatches?: boolean;
    patchGenerator?: PatchGeneratorFn;
    maxPatchRatio?: number;
    bsdiffBin?: string;
  },
  fetchImpl?: OtaFetch
): Promise<Record<string, unknown>>;
export function registerEmbeddedBundle(
  options: {
    platform: OtaPlatform;
    runtimeVersion: string;
    embeddedBundlePath: string;
    embeddedUpdateId: string;
    serverUrl: string;
    token: string;
    dryRun?: boolean;
  },
  fetchImpl?: OtaFetch
): Promise<Record<string, unknown>>;
export function rollbackOta(
  options: {
    platform: OtaPlatform;
    runtimeVersion: string;
    channel?: string;
    toEmbedded?: boolean;
    updateId?: string;
    expectedCurrentUpdateId?: string;
    idempotencyKey?: string;
    serverUrl: string;
    token: string;
    dryRun?: boolean;
  },
  fetchImpl?: OtaFetch
): Promise<Record<string, unknown>>;
