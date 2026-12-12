import assert from 'node:assert/strict';
import { type generateKeyPair, jwtVerify } from 'jose';
import type { Pool } from 'pg';
import {
  BUILDER_PILOT_ISSUER as issuer,
  BUILDER_PILOT_RESOURCE as resource,
} from '../../src/lib/builder-connector/resource.ts';
import type { AuthStorage } from './storage.ts';
import type { createTestBrowser } from './test-browser.ts';

interface TokenPair {
  access_token: string;
  refresh_token: string;
}

interface RefreshFixture {
  actorUserId: string;
  clientId: string;
  connectionId: string;
  pool: Pool;
  publicKey: Awaited<ReturnType<typeof generateKeyPair>>['publicKey'];
  refreshToken: string;
  scope: string;
  send: ReturnType<typeof createTestBrowser>['send'];
  storage: Pick<AuthStorage, 'revoke'>;
}

export async function verifyPilotRefresh({
  actorUserId,
  clientId,
  connectionId,
  pool,
  publicKey,
  refreshToken,
  scope,
  send,
  storage,
}: RefreshFixture) {
  const refresh = (token: string, target?: string) =>
    send('/token', {
      client_id: clientId,
      grant_type: 'refresh_token',
      refresh_token: token,
      ...(target ? { resource: target } : {}),
    });
  const result = await refresh(refreshToken);
  assert.equal(result.status, 200);
  const renewed = JSON.parse(result.text) as TokenPair;
  assert(renewed.refresh_token);
  assert.notEqual(renewed.refresh_token, refreshToken);
  const verified = await jwtVerify(renewed.access_token, publicKey, {
    issuer,
    audience: resource,
  });
  assert.equal(verified.payload.sub, actorUserId);
  assert.equal(verified.payload.connectionId, connectionId);
  assert.equal(verified.payload.scope, scope);

  // Expire only the isolated fixture's browser sessions after rotation.
  // The connection and its current grant remain active.
  const expired = await pool.query(
    "UPDATE builder_authorization.provider_records SET expires_at=now() WHERE model='Session' AND expires_at>now()"
  );
  assert(expired.rowCount && expired.rowCount > 0);
  const explicit = await refresh(renewed.refresh_token, resource);
  assert.equal(explicit.status, 200);
  const rotated = JSON.parse(explicit.text) as TokenPair;
  assert(rotated.refresh_token);
  await storage.revoke(connectionId);
  assert.equal((await refresh(rotated.refresh_token)).status, 400);
}
