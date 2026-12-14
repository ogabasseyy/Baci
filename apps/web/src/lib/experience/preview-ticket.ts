import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import {
  previewConnection,
  previewTicketClaims,
} from '../../schemas/experience-preview-ticket';
import { BUILDER_PILOT_MCP_ORIGIN } from '../builder-connector/resource';
import type { BuilderIdentity } from '../builder-connector/types';

type Grant = Pick<
  BuilderIdentity,
  'actorUserId' | 'connectionId' | 'grantVersion'
>;
type Selection = { merchantId: string; buildId: string; routeId?: string };
const lifetime = 30000;
function sign(key: string, payload: string, input: Selection) {
  const purpose = createHmac('sha256', key)
    .update('baci/preview-launch/v1')
    .digest();
  return createHmac('sha256', purpose)
    .update(
      JSON.stringify([
        BUILDER_PILOT_MCP_ORIGIN,
        'POST',
        '/api/builder-experience/preview',
        input.merchantId,
        input.buildId,
        input.routeId ?? null,
        payload,
      ])
    )
    .digest('hex');
}
export function issuePreviewTicket(
  key: string,
  grant: Grant,
  input: Selection
) {
  const claims = previewTicketClaims.parse({
    ...grant,
    // Reserve five seconds of the pilot’s maximum acceptance window for clock skew.
    expiresAt: Date.now() + lifetime - 5000,
    nonce: randomUUID(),
  });
  const payload = Buffer.from(JSON.stringify(claims)).toString('base64url');
  return `${payload}.${sign(key, payload, input)}`;
}
function brokerFailure(error: unknown): never {
  if (error instanceof Error && error.message === 'Reconnect Baci to continue.')
    throw Error('INVALID_GRANT');
  throw Error('PREVIEW_BUSY');
}
// Only the single pilot process redeems tickets. The broker rechecks live
// access and the launch RPC binds the preview to the same connection version.
export function createPreviewRedeemer(
  key: string,
  auth: {
    readConnection(id: string): Promise<unknown>;
    resolveLinkedAccessToken(
      grant: Grant,
      minimumValidityMs: number
    ): Promise<string>;
  }
) {
  // Only one pilot runs, with non-overlapping lifetimes. Both bounds use
  // the pilot clock. A previous acceptance required expiresAt <= now +
  // lifetime, even when the issuer clock was ahead. Reject that whole window.
  // Time spent waiting for workers already ages previous tickets. No listener
  // can redeem them during startup, so readiness need not restart the clock.
  const previousWindowEnd = Date.now() + lifetime;
  const used = new Map<string, { actor: string; end: number }>();
  return async (ticket: string, input: Selection) => {
    const match = /^([a-zA-Z0-9_-]{1,1024})\.([0-9a-f]{64})$/.exec(ticket);
    if (
      !match ||
      !timingSafeEqual(
        Buffer.from(match[2]),
        Buffer.from(sign(key, match[1], input))
      )
    )
      throw Error('INVALID_TICKET');
    const claims = previewTicketClaims.parse(
      JSON.parse(Buffer.from(match[1], 'base64url').toString())
    );
    const { connectionId, actorUserId, grantVersion, expiresAt, nonce } =
      claims;
    const now = Date.now();
    if (now <= previousWindowEnd) throw Error('PREVIEW_WARMING');
    let actorCount = 0;
    for (const [id, { actor, end }] of used) {
      if (end <= now) used.delete(id);
      else if (actor === actorUserId) actorCount++;
    }
    if (expiresAt <= now || expiresAt > now + lifetime || used.has(nonce))
      throw Error('INVALID_TICKET');
    if (actorCount >= 128 || used.size >= 4096) throw Error('PREVIEW_BUSY');
    // Reserve before awaiting the broker. Even failed checks require a fresh ticket.
    used.set(nonce, { actor: actorUserId, end: expiresAt });
    const row = previewConnection.parse(
      await auth.readConnection(connectionId).catch(brokerFailure)
    );
    if (
      row.actorUserId !== actorUserId ||
      row.connectionId !== connectionId ||
      row.grantVersion !== grantVersion ||
      row.allowedMerchantIds[0] !== input.merchantId ||
      Date.parse(row.expiresAt) <= Date.now() ||
      !row.scopes.includes('storefront.read') ||
      !row.scopes.includes('storefront.write')
    )
      throw Error('INVALID_GRANT');
    const identity: BuilderIdentity = {
      actorUserId,
      connectionId,
      grantVersion,
      scopes: new Set(['storefront.read', 'storefront.write']),
      allowedMerchantIds: [input.merchantId],
      allowCreateStore: false,
    };
    const token = await auth
      .resolveLinkedAccessToken(identity, 65000)
      .catch(brokerFailure);
    if (expiresAt <= Date.now()) throw Error('INVALID_TICKET');
    return { identity, token };
  };
}
