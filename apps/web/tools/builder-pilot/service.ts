import { readFile } from 'node:fs/promises';
import { isCanonicalPilotOriginKey } from '@baci/shared/experience/canonical-origin-key';
import { createClient } from '@supabase/supabase-js';
import { createBuilderPilotMcpHttpHandler } from '../../builder-mcp-server/pilot-http';
import {
  BUILDER_PILOT_MCP_HOST,
  BUILDER_PILOT_MCP_ORIGIN,
} from '../../src/lib/builder-connector/resource';
import { createBuilderPilotGateway } from '../../src/lib/builder-gateway/pilot';
import { installProductionExperiencePilotPreview } from '../../src/lib/experience/install-production-experience-pilot-preview';
import { createPreviewRedeemer } from '../../src/lib/experience/preview-ticket';
import { createProductionExperiencePilot } from '../../src/lib/experience/production-pilot';
import { builderRuntimeSchema } from '../../src/schemas/builder-runtime';
import { openPilotAuth } from './auth-service';
import { createPilotBuildHandoff } from './build-handoff';
import { pilotLifecycle } from './lifecycle';
import { listenPilot } from './listeners';
import { openPilotNext } from './next-service';
import { readPrivateAuthConfig } from './private-config-file';
import { assertPrivateDirectory } from './private-directory';
import { parseProductionAuthConfig } from './production-config';
import { provisionPrivatePilotStore } from './provision-private-store';
import { createBuilderPilotRuntimePorts } from './runtime/ports';
import { waitForPilotWorkers } from './worker-readiness';

const root = '/var/lib/baci-builder-pilot';
const directory = `${root}/config`;
export async function startPilot() {
  if (
    process.env.BUILDER_PRIVATE_PILOT !== '1' ||
    process.env.NODE_ENV !== 'production' ||
    process.env.NEXT_PUBLIC_ROOT_DOMAIN !== BUILDER_PILOT_MCP_HOST
  )
    throw Error('PILOT_DISABLED');
  const config = parseProductionAuthConfig(
    await readPrivateAuthConfig(`${directory}/auth.json`)
  );
  if (
    process.env.NEXT_PUBLIC_SUPABASE_URL !== config.supabase.url ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY !== config.supabase.anonKey
  )
    throw Error('PILOT_PROJECT_MISMATCH');
  const runtime = builderRuntimeSchema.parse(
    await readPrivateAuthConfig(`${directory}/runtime.json`)
  );
  const credentials = process.env.CREDENTIALS_DIRECTORY;
  if (!credentials?.startsWith('/')) throw Error('MISSING_ORIGIN_CREDENTIAL');
  const originKey =
    /^BACI_BUILDER_OUTPUT_ORIGIN_KEY=([A-Za-z0-9_-]{43})\n?$/.exec(
      await readFile(`${credentials}/origin.env`, 'utf8')
    )?.[1];
  if (!isCanonicalPilotOriginKey(originKey))
    throw Error('INVALID_ORIGIN_CREDENTIAL');
  const artifactDirectory = `${root}/artifacts`;
  await assertPrivateDirectory(artifactDirectory);
  const life = pilotLifecycle();
  try {
    const auth = await openPilotAuth(
      config,
      await readFile(`${directory}/ca.crt`, 'utf8'),
      undefined,
      provisionPrivatePilotStore
    );
    life.add(auth.close);
    const target = {
      ownerId: config.pilot.actorUserId,
      merchantId: config.pilot.merchantId,
      readEnrolledTarget: auth.readEnrolledTarget,
    };
    const gateway = createBuilderPilotGateway({
      ...target,
      authRuntime: auth.authRuntime,
      jwks: auth.jwks,
      supabase: config.supabase,
    });
    const ports = createBuilderPilotRuntimePorts({
      ...runtime,
      previewOrigin: BUILDER_PILOT_MCP_ORIGIN,
      supabase: config.supabase,
      resolveLinkedAccessToken: auth.authRuntime.resolveLinkedAccessToken,
    });
    life.add(ports.close);
    const pilot = createProductionExperiencePilot({
      ...ports,
      ...target,
      artifactDirectory,
      hostOrigin: BUILDER_PILOT_MCP_ORIGIN,
      executionOrigin: 'https://baci-builder-output.ogabassey-ai.workers.dev',
      canonicalBase(slug) {
        if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(slug))
          throw Error('INVALID_STORE_SLUG');
        return `https://${slug}.mybaci.store`;
      },
      publicClient: createClient(config.supabase.url, config.supabase.anonKey, {
        auth: {
          persistSession: false,
          autoRefreshToken: false,
          detectSessionInUrl: false,
        },
      }),
    });
    life.add(pilot.dispose);
    life.add(
      installProductionExperiencePilotPreview({
        executionOrigin: pilot.executionOrigin,
        owner: config.onboarding
          ? {
              ...pilot.owner,
              redeemPreviewTicket: createPreviewRedeemer(
                config.onboarding.key,
                auth.authRuntime
              ),
            }
          : pilot.owner,
      })
    );
    await waitForPilotWorkers({
      runnerEndpoint: runtime.runner.endpoint,
      verifierPort: runtime.verifierPort,
    });
    const next = await openPilotNext();
    life.add(next.close);
    const builds = createPilotBuildHandoff((ctx, input) =>
      pilot.dispatcher.finalizeBuild(ctx, input)
    );
    life.add(builds.close);
    const mcp = createBuilderPilotMcpHttpHandler(
      gateway.createMcpDependencies({
        ...pilot.dispatcher,
        startPilotBuild: builds.start,
        readPilotFailure: builds.readFailure,
      })
    );
    life.add(
      await listenPilot({
        originKey,
        authRuntime: auth.authRuntime,
        mcp,
        pilot,
        nextHandler: next.nextHandler,
      })
    );
    return life.close;
  } catch {
    await life.close();
    throw Error('PILOT_START_FAILED');
  }
}
