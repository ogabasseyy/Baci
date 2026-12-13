import { createRunnerExecutor } from '../../../tools/experience-runner/runner-transport';
import type { ExperienceCompositionSettings } from './compose-runtime';
import {
  createProductionPrivateExperience,
  type PrivateExperienceSettings,
} from './production-private-experience';
import { createProductionStorefront } from './production-storefront';

/** Explicit, disabled-by-default production composition for the complete
 * lifecycle. A trusted operator must separately install ports and gates. */
export function createProductionExperienceIntegration(
  settings: PrivateExperienceSettings & {
    catalogImages?: ReadonlyMap<string, { assetId: string; alt: string }>;
    authenticate: ExperienceCompositionSettings['authenticate'];
    resolveUserClient: ExperienceCompositionSettings['dispatcher']['resolveUserClient'];
    legacyGateway: ExperienceCompositionSettings['legacyGateway'];
    approval: NonNullable<ExperienceCompositionSettings['owner']['approval']>;
  }
) {
  const runtime = createProductionPrivateExperience(settings);
  const publishRender = runtime.guarded(
    createRunnerExecutor({ ...settings.runner, lane: 'public-render' })
  );
  const published = createProductionStorefront({
    client: settings.publicClient,
    artifactDirectory: settings.artifactDirectory,
    executionOrigin: settings.executionOrigin,
    canonicalBase: settings.canonicalBase,
    catalogImages: settings.catalogImages,
    execute: (kind, payload) => publishRender(kind, payload),
  });
  const composition: ExperienceCompositionSettings = {
    profile: 'production',
    hostOrigin: settings.previewOrigin ?? settings.hostOrigin,
    runtimeBase: settings.executionOrigin,
    authenticate: async (request) => {
      runtime.ensureActive();
      const identity = await settings.authenticate(request);
      runtime.ensureActive();
      return identity;
    },
    legacyGateway: settings.legacyGateway,
    dispatcher: {
      ...runtime.dispatcher,
      resolveUserClient: async (identity) => {
        runtime.ensureActive();
        const client = await settings.resolveUserClient(identity);
        runtime.ensureActive();
        return client;
      },
    },
    owner: { ...runtime.owner, approval: settings.approval },
    storefront: published.runtime,
  };
  return {
    composition,
    deliver: (request: Request) =>
      runtime.guardedDelivery(() =>
        new URL(request.url).pathname.startsWith('/resource/')
          ? runtime.privateDelivery(request)
          : published.deliver(request)
      ),
    dispose: runtime.dispose,
  };
}
