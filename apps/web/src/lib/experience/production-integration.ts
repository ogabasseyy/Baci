import type {
  ExperienceManifest,
  PublicBootstrap,
} from '@baci/shared/experience';
import type { SupabaseClient } from '@supabase/supabase-js';
import { BUILDER_PILOT_MCP_ORIGIN } from '@/lib/builder-connector/resource';
import { captureExperience } from '../../../tools/experience-runner/capture-route';
import { createProductionPreviewDelivery } from '../../../tools/experience-runner/preview-delivery';
import { createRunnerExecutor } from '../../../tools/experience-runner/runner-transport';
import {
  type OwnerRequestContext,
  requireExperienceOwner,
} from './authorization';
import type { ExperienceCompositionSettings } from './compose-runtime';
import { installExperienceExecutionOrigin } from './execution-origin-runtime';
import {
  createProductionPrerenderPipeline,
  type PrerenderPipelineSettings,
} from './local-prerender-pipeline';
import {
  type ExperienceOwnerRuntime,
  installPilotExperienceOwnerRuntime,
} from './owner-runtime';
import { createPreviewVault } from './preview-service';
import {
  createPrivateExperienceCapture,
  type RecordedPrivateCapture,
} from './private-capture-service';
import { productionDeliveryOrigins } from './production-origins';
import { createProductionStorefront } from './production-storefront';
import type { ExperienceDispatcherDependencies } from './tool-dispatcher';

interface PrivateExperienceSettings {
  hostOrigin: string;
  previewOrigin?: string;
  executionOrigin: string;
  artifactDirectory: string;
  canonicalBase: (slug: string) => string;
  publicClient: SupabaseClient;
  runner: Parameters<typeof createRunnerExecutor>[0];
  build: Omit<
    PrerenderPipelineSettings['build'],
    'execute' | 'profile' | 'hostOrigin'
  >;
  bootstrap(
    ctx: OwnerRequestContext,
    manifest: ExperienceManifest,
    routeId: string
  ): Promise<PublicBootstrap>;
  recordCapture?(capture: RecordedPrivateCapture): Promise<void>;
  remoteCapture?: ReturnType<typeof createPrivateExperienceCapture>;
}

interface PilotOwner {
  merchantId: string;
  ownerId: string;
}

function createProductionPrivateExperience(
  settings: PrivateExperienceSettings,
  pilot?: PilotOwner
) {
  const previewOrigin = settings.previewOrigin ?? settings.hostOrigin;
  productionDeliveryOrigins({
    executionOrigin: settings.executionOrigin,
    hostOrigins: [settings.hostOrigin, previewOrigin],
  });
  if (!settings.remoteCapture && !settings.recordCapture)
    throw Error('VERIFIER_NOT_CONFIGURED');
  if (settings.build.toolchainDigest !== settings.runner.toolchainDigest)
    throw Error('TOOLCHAIN_MISMATCH');
  let active = true;
  const guarded =
    (
      remoteExecute: ReturnType<typeof createRunnerExecutor>
    ): typeof remoteExecute =>
    async (kind, payload) => {
      if (!active) throw Error('PROFILE_DISABLED');
      const result = await remoteExecute(kind, payload);
      if (!active) throw Error('PROFILE_DISABLED');
      return result;
    };
  const execute = guarded(
    createRunnerExecutor({ ...settings.runner, lane: 'owner' })
  );
  const vault = createPreviewVault({
    origin: settings.executionOrigin,
    now: Date.now,
    async isActive(binding) {
      if (!active) return false;
      const result = await settings.publicClient.rpc(
        'experience_preview_binding_active',
        { p_binding: binding }
      );
      return active && !result.error && result.data === true;
    },
  });
  const pipelines = new Map<
    string,
    {
      pipeline: ReturnType<typeof createProductionPrerenderPipeline>;
      capture: ReturnType<typeof createPrivateExperienceCapture>;
    }
  >();
  const pipelineFor = async (
    input: OwnerRequestContext,
    scope: 'storefront.read' | 'storefront.write' = 'storefront.write'
  ) => {
    if (!active) throw Error('PROFILE_DISABLED');
    if (pilot && input.merchantId !== pilot.merchantId)
      throw Error('NOT_FOUND');
    const owner = await requireExperienceOwner(input, scope);
    if (pilot && owner.actorUserId !== pilot.ownerId) throw Error('NOT_FOUND');
    const merchant = await owner.supabase
      .from('merchants')
      .select('slug')
      .eq('id', owner.merchantId)
      .maybeSingle();
    if (
      merchant.error ||
      !merchant.data ||
      typeof merchant.data.slug !== 'string' ||
      !/^[a-z0-9][a-z0-9-]{0,99}$/.test(merchant.data.slug)
    )
      throw Error('NOT_FOUND');
    const canonicalBase = settings.canonicalBase(merchant.data.slug);
    const canonicalOrigin = new URL(canonicalBase).origin;
    productionDeliveryOrigins({
      executionOrigin: settings.executionOrigin,
      hostOrigins: [canonicalOrigin, previewOrigin],
    });
    const key = JSON.stringify([owner.merchantId, canonicalBase]);
    let entry = pipelines.get(key);
    if (!entry) {
      const pipeline = createProductionPrerenderPipeline({
        artifactDirectory: settings.artifactDirectory,
        canonicalBase,
        executionOrigin: settings.executionOrigin,
        vault,
        build: {
          ...settings.build,
          hostOrigin: canonicalOrigin,
          previewOrigin,
          execute,
        },
        bootstrap: settings.bootstrap,
      });
      const capture =
        settings.remoteCapture ??
        createPrivateExperienceCapture({
          profile: 'production',
          hostOrigin: canonicalOrigin,
          previewOrigin,
          bootstrap: settings.bootstrap,
          record:
            settings.recordCapture ??
            (() => Promise.reject(Error('VERIFIER_NOT_CONFIGURED'))),
          capture: (input) => captureExperience(input, execute),
        });
      if (pipelines.size >= 32) {
        const oldest = pipelines.keys().next().value;
        if (oldest) pipelines.delete(oldest);
      }
      entry = { pipeline, capture };
      pipelines.set(key, entry);
    }
    if (!active) throw Error('PROFILE_DISABLED');
    return entry;
  };
  const privateDelivery = createProductionPreviewDelivery({
    vault,
    executionOrigin: settings.executionOrigin,
    hostOrigins: [previewOrigin],
    sandboxDocument: Boolean(pilot),
  });
  const dispatcher: Omit<
    ExperienceDispatcherDependencies,
    'resolveUserClient'
  > = {
    rendering: 'prerender-private',
    finalizeBuild: async (ctx, input) =>
      (await pipelineFor(ctx)).pipeline.finalizeBuild(ctx, input),
    readPerformance: async (binding, trusted) =>
      trusted
        ? (
            await pipelineFor(trusted.ctx, 'storefront.read')
          ).pipeline.readPerformance(binding, trusted)
        : undefined,
    preview: async (ctx, input) => (await pipelineFor(ctx)).capture(ctx, input),
  };
  const owner: ExperienceOwnerRuntime = {
    ...(pilot
      ? {
          assertPreviewScope(merchantId: string, actorUserId: string) {
            if (!active) throw Error('PROFILE_DISABLED');
            if (
              merchantId !== pilot.merchantId ||
              actorUserId !== pilot.ownerId
            ) {
              throw Error('NOT_FOUND');
            }
          },
        }
      : {}),
    createPreviewLaunch: async (ctx, input) => {
      if (pilot && ctx.requestOrigin !== previewOrigin)
        throw Error('NOT_FOUND');
      return (await pipelineFor(ctx)).pipeline.owner.createPreviewLaunch(
        ctx,
        input
      );
    },
  };
  const ensureActive = () => {
    if (!active) throw Error('PROFILE_DISABLED');
  };
  const guardedDelivery = async (deliver: () => Promise<Response>) => {
    const response = active ? await deliver() : undefined;
    return active && response
      ? response
      : new Response(null, {
          status: 503,
          headers: { 'Cache-Control': 'no-store' },
        });
  };
  return {
    dispatcher,
    owner,
    privateDelivery,
    guarded,
    ensureActive,
    guardedDelivery,
    dispose() {
      active = false;
      pipelines.clear();
    },
  };
}

/** Private pilot ports share the same in-process vault. The only supported
 * ingress for its untrusted output is the dedicated HTTPS origin. */
export function createProductionExperiencePilot(
  settings: Omit<
    PrivateExperienceSettings,
    'previewOrigin' | 'recordCapture' | 'remoteCapture'
  > &
    PilotOwner & {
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
  const published = createProductionStorefront({
    client: settings.publicClient,
    artifactDirectory: settings.artifactDirectory,
    executionOrigin: settings.executionOrigin,
    canonicalBase: settings.canonicalBase,
    catalogImages: settings.catalogImages,
    execute: runtime.guarded(
      createRunnerExecutor({ ...settings.runner, lane: 'public-render' })
    ),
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
