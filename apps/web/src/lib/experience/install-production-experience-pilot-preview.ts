import { installExperienceExecutionOrigin } from './execution-origin-runtime';
import { installPilotExperienceOwnerRuntime } from './pilot-owner-runtime';
import type { createProductionExperiencePilot } from './production-pilot';

/** Install the pilot preview context shared by separately bundled Node entries. */
export function installProductionExperiencePilotPreview(
  pilot: Pick<
    ReturnType<typeof createProductionExperiencePilot>,
    'executionOrigin' | 'owner'
  >
) {
  const removeOrigin = installExperienceExecutionOrigin(pilot.executionOrigin);
  try {
    const removeOwner = installPilotExperienceOwnerRuntime(pilot.owner);
    return () => {
      removeOwner();
      removeOrigin();
    };
  } catch (error) {
    removeOrigin();
    throw error;
  }
}
