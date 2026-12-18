import { createLocalJWKSet, type JSONWebKeySet } from 'jose';
import { z } from 'zod';
import { createBuilderUserClientResolver } from '@/lib/builder-connector/account-linking';
import {
  BuilderAuthenticationError,
  createBuilderAuthenticator,
} from '@/lib/builder-connector/authenticate';
import { builderError } from '@/lib/builder-connector/errors';
import {
  BUILDER_PILOT_ISSUER,
  BUILDER_PILOT_METADATA_URL,
  BUILDER_PILOT_RESOURCE,
} from '@/lib/builder-connector/resource';
import type { BuilderIdentity } from '@/lib/builder-connector/types';
import { createExperienceEvidenceReader } from '@/lib/experience/evidence-read';
import {
  createExperienceToolDispatcher,
  type ExperienceDispatcherDependencies,
} from '@/lib/experience/tool-dispatcher';
import { createExperienceGateway } from '@/lib/experience/tool-gateway';
import { DraftServiceError } from '@/lib/website-builder/mutation-authorization';
import { createListStorefrontsService } from '@/lib/website-builder/read-storefront';
import { builderInputSchemas } from '@/schemas/builder-mcp';
import { experienceError } from '@/schemas/experience-tool-results';
import type { ExperienceToolName } from '@/schemas/experience-tools';
import { pilotBuilderTools } from '../../../builder-mcp-server/pilot-builder-tools';
import { pilotExperienceTools } from '../../../builder-mcp-server/pilot-experience-tools';
import type { BuilderMcpDependencies } from '../../../builder-mcp-server/registry';
import { createPilotTargetMatcher } from '../../../tools/builder-auth/create-pilot-target-matcher';
import type { ReadEnrolledPilotTarget } from '../../../tools/builder-auth/pilot-policy';
import { type BuilderGatewayHandler, createBuilderGateway } from './gateway';

export function createBuilderPilotGateway(settings: {
  authRuntime: Pick<
    Parameters<typeof createBuilderAuthenticator>[0],
    'readConnection'
  > &
    Pick<
      Parameters<typeof createBuilderUserClientResolver>[0],
      'resolveLinkedAccessToken'
    >;
  jwks: JSONWebKeySet;
  supabase: Parameters<typeof createBuilderUserClientResolver>[0]['supabase'];
  ownerId: string;
  merchantId: string;
  readEnrolledTarget?: ReadEnrolledPilotTarget;
}) {
  const ownerId = z.uuid().parse(settings.ownerId);
  const merchantId = z.uuid().parse(settings.merchantId);
  const matchesTarget = createPilotTargetMatcher({
    ownerId,
    merchantId,
    readEnrolledTarget: settings.readEnrolledTarget,
  });
  const authenticateCanonical = createBuilderAuthenticator({
    key: createLocalJWKSet(settings.jwks),
    issuer: BUILDER_PILOT_ISSUER,
    audience: BUILDER_PILOT_RESOURCE,
    exactAudience: true,
    readConnection: settings.authRuntime.readConnection,
  });
  const assertPilotIdentity = async (identity: BuilderIdentity) => {
    if (
      identity.allowedMerchantIds.length !== 1 ||
      identity.allowCreateStore ||
      identity.scopes.has('storefront.publish')
    ) {
      throw new BuilderAuthenticationError();
    }
    if (
      !(await matchesTarget(
        identity.actorUserId,
        identity.allowedMerchantIds[0]
      ))
    )
      throw new BuilderAuthenticationError();
  };
  const authenticate = async (request: Request) => {
    const identity = await authenticateCanonical(request);
    await assertPilotIdentity(identity);
    return identity;
  };
  const resolveLinkedUser = createBuilderUserClientResolver({
    supabase: settings.supabase,
    resolveLinkedAccessToken: settings.authRuntime.resolveLinkedAccessToken,
  });
  const resolveUserClient = async (
    identity: BuilderIdentity,
    operation?: ExperienceToolName
  ) => {
    await assertPilotIdentity(identity);
    // The local and independent build share one RLS client for a 54-minute
    // attempt. Short pilot operations keep the normal 30-second threshold.
    return resolveLinkedUser(
      identity,
      operation === 'finalize_experience_build' ? 55 * 60_000 : undefined
    );
  };
  const list = createListStorefrontsService({ resolveUserClient });
  const legacy = createBuilderGateway({
    metadataUrl: BUILDER_PILOT_METADATA_URL,
    authenticate,
    async execute(identity, tool, input) {
      if (tool !== 'list_storefronts') return builderError('NOT_FOUND');
      const result = await list(
        identity,
        builderInputSchemas.list_storefronts.parse(input)
      );
      if (
        result.stores.some(
          (store) => store.storefrontId !== identity.allowedMerchantIds[0]
        )
      ) {
        throw new DraftServiceError('NOT_FOUND');
      }
      return result;
    },
  });
  const legacyGateway: BuilderGatewayHandler = (request, name) =>
    pilotBuilderTools.some((tool) => tool === name)
      ? legacy(request, name)
      : Promise.resolve(
          Response.json(builderError('NOT_FOUND'), {
            status: 404,
            headers: { 'Cache-Control': 'no-store' },
          })
        );

  return {
    authenticate,
    resolveUserClient,
    legacyGateway,
    createMcpDependencies(
      dispatcher: Omit<ExperienceDispatcherDependencies, 'resolveUserClient'>
    ) {
      const experience = createExperienceGateway({
        metadataUrl: BUILDER_PILOT_METADATA_URL,
        authenticate,
        execute: createExperienceToolDispatcher({
          ...dispatcher,
          resolveUserClient,
        }),
      });
      const readEvidence = createExperienceEvidenceReader({
        authenticate,
        resolveUserClient,
      });
      const executeBuilderTool: BuilderMcpDependencies['executeBuilderTool'] =
        async (token, tool, input, signal) => {
          const isBuilderTool = pilotBuilderTools.some((name) => name === tool);
          if (
            !isBuilderTool &&
            !pilotExperienceTools.some((name) => name === tool)
          ) {
            return experienceError('NOT_FOUND');
          }
          const request = new Request(BUILDER_PILOT_RESOURCE, {
            method: 'POST',
            headers: {
              authorization: `Bearer ${token}`,
              'content-type': 'application/json',
            },
            body: JSON.stringify(input),
            signal,
          });
          const response = await (isBuilderTool ? legacyGateway : experience)(
            request,
            tool
          );
          return response.json();
        };
      return {
        async verifyAccessToken(token: string) {
          await authenticate(
            new Request(BUILDER_PILOT_RESOURCE, {
              headers: { authorization: `Bearer ${token}` },
            })
          );
        },
        executeBuilderTool,
        experience: {
          enabled: true,
          async readImage(token, evidenceId, signal) {
            const response = await readEvidence(
              new Request(BUILDER_PILOT_RESOURCE, {
                headers: { authorization: `Bearer ${token}` },
                signal,
              }),
              evidenceId
            );
            const mimeType = response.headers.get('content-type');
            if (
              !response.ok ||
              (mimeType !== 'image/png' && mimeType !== 'image/jpeg')
            ) {
              throw new Error('Evidence unavailable.');
            }
            return {
              type: 'image',
              mimeType,
              data: Buffer.from(await response.arrayBuffer()).toString(
                'base64'
              ),
            };
          },
        },
      } satisfies Pick<
        BuilderMcpDependencies,
        'executeBuilderTool' | 'experience'
      > & {
        verifyAccessToken: (token: string) => Promise<void>;
      };
    },
  };
}
