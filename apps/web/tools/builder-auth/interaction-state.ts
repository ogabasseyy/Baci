import { createHash, randomBytes } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { builderInteractionPending } from '../../src/schemas/builder-interaction-pending.ts';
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

export type { PendingInteraction } from '../../src/schemas/builder-interaction-pending.ts';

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
  const peek = async (req: IncomingMessage) => {
    const secret = browserSecret(req);
    if (!secret) throw new Error('Reconnect Baci to continue.');
    return builderInteractionPending.parse(
      await storage.readTransaction(hash(secret), hash(`browser:${secret}`))
    );
  };
  return {
    put,
    take,
    peek,
    clear(res: ServerResponse) {
      res.setHeader(
        'set-cookie',
        `${cookieName}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`
      );
    },
  };
}
