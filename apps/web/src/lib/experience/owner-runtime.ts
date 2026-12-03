import type { SupabaseClient } from '@supabase/supabase-js';
import type { PerformanceReader } from './performance-read';
export interface ExperienceOwnerRuntime {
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
    },
    input: { buildId: string; routeId?: string }
  ): Promise<unknown>;
}
let installed: ExperienceOwnerRuntime | undefined;
// A dedicated Node pilot and separately bundled Next routes share this slot.
const pilotKey = Symbol.for('baci.experience.pilot-owner-runtime');
type PilotGlobal = typeof globalThis & {
  [pilotKey]?: ExperienceOwnerRuntime;
};

export function installPilotExperienceOwnerRuntime(
  runtime: ExperienceOwnerRuntime
) {
  const processState = globalThis as PilotGlobal;
  if (installed || processState[pilotKey])
    throw Error('Experience runtime already installed');
  processState[pilotKey] = runtime;
  return () => {
    if (processState[pilotKey] === runtime) delete processState[pilotKey];
  };
}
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
