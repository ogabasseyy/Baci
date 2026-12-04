// @vitest-environment node
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { expect, it, vi } from 'vitest';
import {
  BUILDER_ISSUER,
  BUILDER_PILOT_ISSUER,
  BUILDER_PILOT_METADATA_URL,
  BUILDER_PILOT_RESOURCE,
  BUILDER_RESOURCE,
} from '@/lib/builder-connector/resource';
import { createBuilderPilotGateway } from './pilot';

const ownerId = '71111111-1111-4111-8111-111111111111';
const merchantId = '62222222-2222-4222-8222-222222222222';
const connectionId = '53333333-3333-4333-8333-333333333333';
const otherId = '44444444-4444-4444-8444-444444444444';

async function fixture(
  readEnrolledTarget?: Parameters<
    typeof createBuilderPilotGateway
  >[0]['readEnrolledTarget']
) {
  const { publicKey, privateKey } = await generateKeyPair('ES256', {
    extractable: true,
  });
  const row = {
    actorUserId: ownerId,
    connectionId,
    grantVersion: 1,
    scopes: ['storefront.read', 'storefront.write'],
    allowedMerchantIds: [merchantId],
    allowCreateStore: false,
    status: 'active',
    expiresAt: new Date(Date.now() + 60000).toISOString(),
    revokedAt: null,
  };
  const readConnection = vi.fn().mockResolvedValue(row);
  const resolveLinkedAccessToken = vi.fn();
  const gateway = createBuilderPilotGateway({
    ownerId,
    merchantId,
    readEnrolledTarget,
    jwks: { keys: [await exportJWK(publicKey)] },
    supabase: { url: 'https://example.invalid', anonKey: 'unused' },
    authRuntime: { readConnection, resolveLinkedAccessToken },
  });
  const dispatcher = { finalizeBuild: vi.fn(), preview: vi.fn() };
  const mcp = gateway.createMcpDependencies(dispatcher);
  const mint = (
    audience: string | string[] = BUILDER_PILOT_RESOURCE,
    issuer = BUILDER_PILOT_ISSUER,
    subject = ownerId
  ) =>
    new SignJWT({ connectionId, grantVersion: 1, scope: row.scopes.join(' ') })
      .setProtectedHeader({ alg: 'ES256', typ: 'at+jwt' })
      .setSubject(subject)
      .setIssuer(issuer)
      .setAudience(audience)
      .setExpirationTime('1m')
      .sign(privateKey);
  return {
    gateway,
    mcp,
    mint,
    row,
    readConnection,
    resolveLinkedAccessToken,
    dispatcher,
  };
}

it('rechecks the live grant and admits only the configured owner and merchant', async () => {
  const { mcp, mint, readConnection, row, resolveLinkedAccessToken } =
    await fixture();
  const token = await mint();
  await expect(mcp.verifyAccessToken(token)).resolves.toBeUndefined();
  await expect(
    mcp.verifyAccessToken(await mint(BUILDER_RESOURCE))
  ).rejects.toThrow();
  await expect(
    mcp.verifyAccessToken(await mint(BUILDER_PILOT_RESOURCE, BUILDER_ISSUER))
  ).rejects.toThrow();
  await expect(
    mcp.verifyAccessToken(
      await mint([BUILDER_PILOT_RESOURCE, BUILDER_RESOURCE])
    )
  ).rejects.toThrow();
  for (const changes of [
    { actorUserId: otherId },
    { allowedMerchantIds: [otherId] },
    { allowCreateStore: true },
    { grantVersion: 2 },
    { status: 'revoked' },
  ]) {
    readConnection.mockResolvedValueOnce({ ...row, ...changes });
    await expect(mcp.verifyAccessToken(token)).rejects.toThrow(
      'Reconnect Baci'
    );
  }
  expect(resolveLinkedAccessToken).not.toHaveBeenCalled();
});

it('blocks direct prohibited tool names and refuses a different storefront before requesting a user client', async () => {
  const {
    gateway,
    mcp,
    mint,
    readConnection,
    resolveLinkedAccessToken,
    dispatcher,
  } = await fixture();
  const token = await mint();
  await expect(
    mcp.executeBuilderTool(token, 'apply_experience', {})
  ).resolves.toMatchObject({ code: 'NOT_FOUND' });
  await expect(
    mcp.executeBuilderTool(token, 'publish_experience', {})
  ).resolves.toMatchObject({ code: 'NOT_FOUND' });
  expect(
    (
      await gateway.legacyGateway(
        new Request(BUILDER_PILOT_RESOURCE),
        'create_storefront_draft'
      )
    ).status
  ).toBe(404);
  expect(readConnection).not.toHaveBeenCalled();

  await expect(
    mcp.executeBuilderTool(token, 'preview_experience', {
      storefrontId: otherId,
      buildId: otherId,
      routeId: 'home',
      idempotencyKey: otherId,
    })
  ).resolves.toMatchObject({ code: 'NOT_FOUND' });
  expect(readConnection).toHaveBeenCalledOnce();
  expect(resolveLinkedAccessToken).not.toHaveBeenCalled();
  expect(dispatcher.preview).not.toHaveBeenCalled();
});

it('uses pilot discovery for gateway auth challenges', async () => {
  const { gateway } = await fixture();
  const response = await gateway.legacyGateway(
    new Request(BUILDER_PILOT_RESOURCE, { method: 'POST' }),
    'list_storefronts'
  );
  expect(response.status).toBe(401);
  expect(response.headers.get('www-authenticate')).toContain(
    BUILDER_PILOT_METADATA_URL
  );
});

it('reserves the long JWT lifetime only for a pilot build finalization', async () => {
  const { gateway, row, resolveLinkedAccessToken } = await fixture();
  resolveLinkedAccessToken.mockResolvedValue('linked-upstream');
  vi.stubGlobal('fetch', async () =>
    Response.json({
      id: row.actorUserId,
      aud: 'authenticated',
      role: 'authenticated',
    })
  );
  try {
    const identity = {
      ...row,
      scopes: new Set(['storefront.read', 'storefront.write'] as const),
    };
    await gateway.resolveUserClient(identity, 'finalize_experience_build');
    await gateway.resolveUserClient(identity, 'preview_experience');
    expect(resolveLinkedAccessToken.mock.calls).toEqual([
      [identity, 55 * 60_000],
      [identity, undefined],
    ]);
  } finally {
    vi.unstubAllGlobals();
  }
});

it('adds only the exact enrolled pair after its private store allocation', async () => {
  const enrolledMerchant = '35555555-5555-4555-8555-555555555555';
  const readTarget = vi
    .fn<
      NonNullable<
        Parameters<typeof createBuilderPilotGateway>[0]['readEnrolledTarget']
      >
    >()
    .mockResolvedValue(null);
  const { mcp, mint, readConnection, row } = await fixture(readTarget);
  const token = await mint(
    BUILDER_PILOT_RESOURCE,
    BUILDER_PILOT_ISSUER,
    otherId
  );
  const enrolled = {
    actorUserId: otherId,
    allowedMerchantIds: [enrolledMerchant],
  };
  readConnection.mockResolvedValue({ ...row, ...enrolled });
  await expect(mcp.verifyAccessToken(token)).rejects.toThrow('Reconnect Baci');
  readTarget.mockResolvedValue({
    actorUserId: otherId,
    merchantId: enrolledMerchant,
  });
  await expect(mcp.verifyAccessToken(token)).resolves.toBeUndefined();
  readConnection.mockResolvedValue({
    ...row,
    ...enrolled,
    allowedMerchantIds: [merchantId],
  });
  await expect(mcp.verifyAccessToken(token)).rejects.toThrow('Reconnect Baci');
  readConnection.mockResolvedValue({
    ...row,
    ...enrolled,
    allowCreateStore: true,
  });
  await expect(mcp.verifyAccessToken(token)).rejects.toThrow('Reconnect Baci');
});
