import { BUILDER_PILOT_MCP_ORIGIN } from '@/lib/builder-connector/resource';
import type { ReadEnrolledPilotTarget } from '../../../tools/builder-auth/pilot-policy';
import { installExperienceExecutionOrigin } from './execution-origin-runtime';
import { installPilotExperienceOwnerRuntime } from './owner-runtime';
import {
  createProductionPrivateExperience,
  type PrivateExperienceSettings,
} from './production-integration';

/** Private pilot ports share the same in-process vault. The only supported
 * ingress for its untrusted output is the dedicated HTTPS origin. */
export function createProductionExperiencePilot(
  settings: Omit<
    PrivateExperienceSettings,
    'previewOrigin' | 'recordCapture' | 'remoteCapture'
  > & {
    merchantId: string;
    ownerId: string;
    readEnrolledTarget?: ReadEnrolledPilotTarget;
    remoteCapture: NonNullable<PrivateExperienceSettings['remoteCapture']>;
  }
) {
  if (
    settings.hostOrigin !== BUILDER_PILOT_MCP_ORIGIN ||
    settings.executionOrigin !==
      'https://baci-builder-output.ogabassey-ai.workers.dev'
  )
    throw Error('INVALID_PILOT_ORIGINS');
  const runtime = createProductionPrivateExperience(settings, settings);
  return {
    dispatcher: runtime.dispatcher,
    owner: runtime.owner,
    executionOrigin: settings.executionOrigin,
    deliver: (request: Request) =>
      runtime.guardedDelivery(() => runtime.privateDelivery(request)),
    dispose: runtime.dispose,
  };
}

export function installProductionExperiencePilotPreview(
  pilot: ReturnType<typeof createProductionExperiencePilot>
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
