import type { SupabaseClient } from '@supabase/supabase-js';
import type { BuilderIdentity } from '../builder-connector/types';
import type { PerformanceReader } from './performance-read';
import type { createPreviewRedeemer } from './preview-ticket';
export interface ExperienceOwnerRuntime {
  captureMobileDraft?(
    ctx: import('./authorization').ExperienceContext,
    manifest: import('@baci/shared/experience').ExperienceManifest,
    page?: string
  ): Promise<string>;
  redeemPreviewTicket?: ReturnType<typeof createPreviewRedeemer>;
  assertPreviewScope?(
    merchantId: string,
    actorUserId: string
  ): void | Promise<void>;
  readPerformance?: PerformanceReader;
  approval?: {
    load(client: SupabaseClient, approvalId: string): Promise<unknown>;
    confirm(client: SupabaseClient, approvalId: string): Promise<unknown>;
    loadLifecycle?(
      client: SupabaseClient,
      approvalId: string
    ): Promise<unknown>;
    confirmPublication?(
      client: SupabaseClient,
      approvalId: string
    ): Promise<unknown>;
    confirmModeExit?(
      client: SupabaseClient,
      approvalId: string
    ): Promise<unknown>;
  };
  createPreviewLaunch(
    ctx: {
      supabase: SupabaseClient;
      merchantId: string;
      requestOrigin?: string;
      identity?: BuilderIdentity;
    },
    input: { buildId: string; routeId?: string }
  ): Promise<unknown>;
}
let installed: ExperienceOwnerRuntime | undefined;
const pilotKey = Symbol.for('baci.experience.pilot-owner-runtime');
type PilotGlobal = typeof globalThis & {
  [pilotKey]?: ExperienceOwnerRuntime;
};

/** No automatic installation or future-service import. Task14 owns Node startup. */
export function installExperienceOwnerRuntime(runtime: ExperienceOwnerRuntime) {
  if (getExperienceOwnerRuntime())
    throw Error('Experience runtime already installed');
  installed = runtime;
  return () => {
    if (installed === runtime) installed = undefined;
  };
}
export function getExperienceOwnerRuntime() {
  return installed ?? (globalThis as PilotGlobal)[pilotKey];
}
