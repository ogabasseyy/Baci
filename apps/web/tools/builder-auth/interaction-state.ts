import { createHash, randomBytes } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  builderInteractionPending,
  type PendingInteraction,
} from '../../src/schemas/builder-interaction-pending.ts';
import { builderPilotScopes } from './pilot-policy.ts';
import type { AuthStorage } from './storage.ts';

const hash = (s: string) => createHash('sha256').update(s).digest('hex');
const cookieName = '__Host-baci-builder-link';
function browserSecret(req: IncomingMessage) {
  return req.headers.cookie
    ?.split(';')
    .map((s) => s.trim())
    .find((s) => s.startsWith(`${cookieName}=`))
    ?.slice(cookieName.length + 1);
}
export async function readForm(req: IncomingMessage) {
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    const b = Buffer.from(chunk);
    size += b.length;
    if (size > 8192) throw new Error('Request too large');
    chunks.push(b);
  }
  return new URLSearchParams(Buffer.concat(chunks).toString('utf8'));
}
export type { PendingInteraction };

export function createInteractionState(storage: AuthStorage) {
  const put = async (res: ServerResponse, value: unknown) => {
    const secret = randomBytes(32).toString('base64url');
    await storage.putTransaction(
      hash(secret),
      hash(`browser:${secret}`),
      value
    );
    res.setHeader(
      'set-cookie',
      `${cookieName}=${secret}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=600`
    );
  };
  const take = async (req: IncomingMessage) => {
    const secret = browserSecret(req);
    if (!secret) throw new Error('Reconnect Baci to continue.');
    return builderInteractionPending.parse(
      await storage.takeTransaction(hash(secret), hash(`browser:${secret}`))
    );
  };
  return {
    put,
    take,
    clear(res: ServerResponse) {
      res.setHeader(
        'set-cookie',
        `${cookieName}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`
      );
    },
  };
}

export function getOnboardingScope(value: unknown) {
  const scopes = String(value ?? '')
    .split(' ')
    .filter(Boolean)
    .sort();
  if (
    scopes.length >= builderPilotScopes.length &&
    new Set(scopes).size === scopes.length &&
    builderPilotScopes.every((scope) => scopes.includes(scope)) &&
    scopes.every(
      (scope) =>
        builderPilotScopes.includes(scope) ||
        scope === 'openid' ||
        scope === 'offline_access'
    )
  )
    return scopes.join(' ');
  return undefined;
}
