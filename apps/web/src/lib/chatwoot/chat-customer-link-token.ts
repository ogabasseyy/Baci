import 'server-only';

import { importPKCS8, importSPKI, jwtVerify, SignJWT } from 'jose';
import { CHAT_CUSTOMER_LINK_ATTRIBUTE } from '@/schemas/chat-customer-link';
import {
  challengeIssuer,
  challengePrivateKeyPem,
  challengePublicKeyPem,
  TOKEN_MAX_LENGTH,
  UUID_PATTERN,
} from './commerce-context-config';

/**
 * A signed note, made when a signed-in shopper opens the store chat, saying
 * "this browser belongs to customer X of store Y". The chat widget stores it
 * on the shopper's conversation, never on their contact (contacts are merged by
 * email or phone); the merchant inbox verifies it before showing order history.
 * Anyone can write their own chat attributes, but only this server can sign, so
 * a forged or edited value never verifies.
 *
 * It reuses the chat engine's existing signing key under its own audience and
 * scope, so no other token of that key is accepted here (and the reverse).
 */
export { CHAT_CUSTOMER_LINK_ATTRIBUTE };
export const CHAT_CUSTOMER_LINK_AUDIENCE = 'baci-chat-customer-link';
const CHAT_CUSTOMER_LINK_SCOPE = 'chat-customer-link';
/**
 * Shorter is safer (a copied note stops working sooner) and the storefront
 * issues a fresh one every time a signed-in shopper opens the chat; the cost is
 * that a chat left alone for longer than this stops showing its customer card.
 */
const CHAT_CUSTOMER_LINK_TTL_SECONDS = 30 * 24 * 60 * 60;

export type VerifiedChatCustomerLink = {
  merchantId: string;
  customerId: string;
  continuitySubject?: string;
};

export async function issueChatCustomerLinkToken(
  input: { merchantId: string; customerId: string; continuitySubject?: string },
  options: { env?: NodeJS.ProcessEnv; now?: Date } = {}
): Promise<string | null> {
  const env = options.env ?? process.env;
  if (
    !UUID_PATTERN.test(input.merchantId) ||
    !UUID_PATTERN.test(input.customerId)
  ) {
    return null;
  }
  try {
    const key = await importPKCS8(challengePrivateKeyPem(env), 'RS256');
    const issuedAt = Math.floor((options.now ?? new Date()).getTime() / 1000);
    return await new SignJWT({
      scope: CHAT_CUSTOMER_LINK_SCOPE,
      ...(input.continuitySubject
        ? { continuity: input.continuitySubject }
        : {}),
      merchant_id: input.merchantId.toLowerCase(),
    })
      .setProtectedHeader({ alg: 'RS256', typ: 'JWT' })
      .setIssuer(challengeIssuer(env))
      .setAudience(CHAT_CUSTOMER_LINK_AUDIENCE)
      .setSubject(input.customerId.toLowerCase())
      .setIssuedAt(issuedAt)
      .setExpirationTime(issuedAt + CHAT_CUSTOMER_LINK_TTL_SECONDS)
      .sign(key);
  } catch {
    // Missing or malformed signing configuration: the feature stays off.
    return null;
  }
}

/**
 * Returns a verifier bound to one store, or null when no usable verification
 * key is configured. The optional challenge public key is enough on its own;
 * without it the key is derived from the private signing key, and a malformed
 * public key turns verification off rather than falling back. The key is
 * imported once so a whole page of chats is cheap.
 */
export async function createChatCustomerLinkVerifier(
  merchantId: string,
  options: { env?: NodeJS.ProcessEnv; now?: Date } = {}
): Promise<
  ((token: unknown) => Promise<VerifiedChatCustomerLink | null>) | null
> {
  const env = options.env ?? process.env;
  let key: Awaited<ReturnType<typeof importSPKI>>;
  let issuer: string;
  try {
    key = await importSPKI(challengePublicKeyPem(env), 'RS256');
    issuer = challengeIssuer(env);
  } catch {
    return null;
  }
  const wanted = merchantId.toLowerCase();
  return async (token) => {
    if (
      typeof token !== 'string' ||
      token.length === 0 ||
      token.length > TOKEN_MAX_LENGTH
    ) {
      return null;
    }
    try {
      const { payload } = await jwtVerify(token, key, {
        algorithms: ['RS256'],
        audience: CHAT_CUSTOMER_LINK_AUDIENCE,
        issuer,
        currentDate: options.now,
      });
      if (
        payload.scope !== CHAT_CUSTOMER_LINK_SCOPE ||
        payload.merchant_id !== wanted ||
        typeof payload.sub !== 'string' ||
        !UUID_PATTERN.test(payload.sub)
      ) {
        return null;
      }
      // The inbox note has a longer lifetime than cross-channel access.
      const age =
        Math.floor((options.now ?? new Date()).getTime() / 1000) -
        (payload.iat ?? 0);
      const subject = payload.continuity;
      return {
        merchantId: wanted,
        customerId: payload.sub,
        ...(age >= 0 &&
        age < 900 &&
        typeof subject === 'string' &&
        /^[a-f0-9]{64}$/.test(subject)
          ? { continuitySubject: subject }
          : {}),
      };
    } catch {
      return null;
    }
  };
}
