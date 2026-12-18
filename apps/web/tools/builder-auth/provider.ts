import Provider, { type Configuration, errors, type JWKS } from 'oidc-provider';

type ConnectionScope =
  | 'storefront.read'
  | 'storefront.write'
  | 'storefront.publish';

import { directoryClients } from '../../src/lib/builder-connector/directory-clients.ts';
import { matchesPilotConnection } from './matches-pilot-connection.ts';
import { isolateMuseSession } from './muse-session.ts';
import {
  type BuilderPilotTarget,
  builderPilotScopes,
  localCodexCallback,
  localCodexId,
  museBuilderClient,
  type ReadEnrolledPilotTarget,
} from './pilot-policy.ts';
import type { AuthStorage } from './storage.ts';
export interface ProviderSettings {
  issuer: string;
  resource: string;
  callback: string;
  clientId: string;
  enableLocalCodex?: boolean;
  cookieKeys: string[];
  jwks: JWKS;
}
function https(value: string) {
  const u = new URL(value);
  if (u.protocol !== 'https:' || u.username || u.password || u.hash)
    throw new Error('Invalid provider HTTPS configuration');
  return u;
}
export function createBuilderProvider(
  settings: ProviderSettings,
  storage: AuthStorage,
  pilot?: BuilderPilotTarget,
  readEnrolledTarget?: ReadEnrolledPilotTarget
) {
  if (
    https(settings.issuer).pathname !== '/' ||
    !settings.clientId ||
    !settings.cookieKeys.length ||
    settings.cookieKeys.some((k) => k.length < 32) ||
    !settings.jwks.keys.length
  )
    throw new Error('Invalid provider configuration');
  https(settings.resource);
  https(settings.callback);
  const partners = pilot ? directoryClients() : [];
  const partnerIds = new Set(partners.map((client) => client.id));
  const localEnabled = Boolean(pilot && settings.enableLocalCodex === true);
  const resourceScopes = pilot
    ? builderPilotScopes
    : ['storefront.read', 'storefront.write', 'storefront.publish'];
  const isPilotGrant = (clientId: string | undefined, scopes?: Set<string>) =>
    Boolean(pilot) &&
    (clientId === settings.clientId ||
      clientId === museBuilderClient.id ||
      (clientId !== undefined && partnerIds.has(clientId)) ||
      (localEnabled && clientId === localCodexId)) &&
    scopes !== undefined &&
    scopes.size === builderPilotScopes.length + Number(scopes.has('openid')) &&
    builderPilotScopes.every((scope) => scopes.has(scope));
  const config: Configuration = {
    adapter: storage.providerAdapter,
    jwks: settings.jwks,
    cookies: { keys: settings.cookieKeys, names: { session: '_session' } },
    clients: [
      { client_id: settings.clientId, redirect_uris: [settings.callback] },
      ...(pilot
        ? [
            {
              client_id: museBuilderClient.id,
              redirect_uris: [...museBuilderClient.callbacks],
            },
          ]
        : []),
      ...partners.map(({ id, callbacks }) => ({
        client_id: id,
        redirect_uris: callbacks,
      })),
      ...(localEnabled
        ? [{ client_id: localCodexId, redirect_uris: [localCodexCallback] }]
        : []),
    ].map((client): NonNullable<Configuration['clients']>[number] => ({
      ...client,
      response_types: ['code'],
      grant_types: ['authorization_code', 'refresh_token'],
      token_endpoint_auth_method: 'none',
      id_token_signed_response_alg: 'ES256',
    })),
    clientAuthMethods: ['none'],
    scopes: ['openid', 'offline_access', ...resourceScopes],
    pkce: { required: () => true },
    // ChatGPT may add openid to the two storefront scopes without requesting
    // offline_access. Both pilot consent screens disclose renewal. Keep the
    // provider default for every other client and scope combination.
    expiresWithSession: (ctx, source) =>
      !source.scopes.has('offline_access') &&
      !isPilotGrant(ctx.oidc.client?.clientId, source.scopes),
    issueRefreshToken: (_ctx, client, source) =>
      client.grantTypeAllowed('refresh_token') &&
      (source.scopes.has('offline_access') ||
        isPilotGrant(client.clientId, source.scopes)),
    rotateRefreshToken: true,
    ttl: {
      // Muse checks for a one-hour minimum even with refresh enabled.
      AccessToken: (_ctx, _token, client) =>
        pilot && client.clientId === museBuilderClient.id ? 3600 : 300,
      AuthorizationCode: 60,
      RefreshToken: 86400,
      Session: 3600,
      Interaction: 600,
      Grant: 2592000,
      IdToken: 300,
    },
    extraTokenClaims: async (ctx, token) => {
      // A refresh can omit resource. Only accept the single audience that
      // oidc-provider resolved from the original grant in that case.
      const params = ctx.oidc.params;
      const boundPilotRefresh =
        params?.grant_type === 'refresh_token' &&
        params.resource === undefined &&
        token.resourceServer?.audience === settings.resource &&
        isPilotGrant(
          ctx.oidc.client?.clientId,
          ctx.oidc.entities.RefreshToken?.scopes
        );
      if (!boundPilotRefresh && params?.resource !== settings.resource)
        throw new errors.InvalidTarget();
      if (!('grantId' in token) || !token.grantId)
        throw new errors.InvalidGrant('Missing grant');
      const row = await storage.readByGrant(token.grantId);
      if (
        row?.status !== 'active' ||
        row.revokedAt ||
        Date.parse(row.expiresAt) <= Date.now() ||
        row.actorUserId !== token.accountId ||
        (pilot &&
          !(await matchesPilotConnection(
            row,
            pilot,
            ctx.oidc.client?.clientId === localCodexId
              ? undefined
              : readEnrolledTarget
          ))) ||
        [...token.scopes].some(
          (scope) => !row.scopes.includes(scope as ConnectionScope)
        )
      )
        throw new errors.InvalidGrant('Invalid builder connection');
      return { connectionId: row.connectionId, grantVersion: row.grantVersion };
    },
    loadExistingGrant: (ctx) => {
      const id = ctx.oidc.result?.consent?.grantId;
      return id ? provider.Grant.find(id) : undefined;
    },
    features: {
      userinfo: { enabled: false },
      devInteractions: { enabled: false },
      registration: { enabled: false },
      revocation: { enabled: true },
      resourceIndicators: {
        enabled: true,
        getResourceServerInfo: (_ctx, value) => {
          if (value !== settings.resource) throw new errors.InvalidTarget();
          return {
            scope: resourceScopes.join(' '),
            audience: settings.resource,
            accessTokenFormat: 'jwt',
            jwt: { sign: { alg: 'ES256' } },
          };
        },
      },
    },
    findAccount: (_ctx, id) => ({
      accountId: id,
      claims: () => ({ sub: id }),
    }),
    interactions: {
      url: (_ctx, interaction) =>
        `/interaction/${encodeURIComponent(interaction.uid)}`,
    },
  };
  const provider = new Provider(settings.issuer, config);
  if (pilot) isolateMuseSession(provider, partnerIds);
  const callback = 'https://chatgpt.com/connector_platform_oauth_redirect';
  if (pilot && settings.callback === callback) {
    provider.use(async (ctx, next) => {
      await next();
      // oidc-provider's form_post page auto-submits the authorization response.
      // Pin its static script across upgrades. Never hash arbitrary HTML here.
      const body = ctx.body;
      if (ctx.type !== 'text/html' || typeof body !== 'string') return;
      const target = [
        callback,
        ...museBuilderClient.callbacks,
        ...partners.flatMap((client) => client.callbacks),
      ].find((uri) => body.includes(`<form method="post" action="${uri}">`));
      if (target) {
        const reviewHop =
          target === callback
            ? ' https://platform.openai.com/apps-manage/oauth'
            : '';
        ctx.set(
          'content-security-policy',
          `default-src 'none'; script-src 'sha256-RdUNylKSz5sOn0fkU1eqAq2AfjeUgGQlHsNg7gbsfrU='; form-action ${target}${reviewHop}; frame-ancestors 'none'; base-uri 'none'`
        );
      }
    });
  }
  // Do not attach provider error logging: errors may carry credentials or prompts.
  return provider;
}
