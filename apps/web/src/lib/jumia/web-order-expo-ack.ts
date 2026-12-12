import 'server-only';
import { isProxy } from 'node:util/types';
import type { ExecuteJumiaExpoSql } from './web-order-expo-settlement';
import { isJumiaOrderUuid } from './web-order-sync-selection';

// A decoded PostgreSQL jsonb object cannot carry executable field access,
// inherited data or proxy traps. Never read an untrusted property directly.
function matchesAck(
  value: unknown,
  expected: Readonly<Record<string, unknown>>
) {
  if (!value || typeof value !== 'object' || isProxy(value)) return false;
  try {
    const proto = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null) return false;
    const fields = Object.entries(expected);
    return (
      Reflect.ownKeys(value).length === fields.length &&
      fields.every(([key, wanted]) => {
        const field = Object.getOwnPropertyDescriptor(value, key);
        return (
          field?.enumerable &&
          Object.hasOwn(field, 'value') &&
          field.value === wanted
        );
      })
    );
  } catch {
    return false;
  }
}

function own(obj: object, key: string): unknown {
  const field = Object.getOwnPropertyDescriptor(obj, key);
  return field?.enumerable && Object.hasOwn(field, 'value')
    ? field.value
    : undefined;
}

// Pending ticket IDs must survive a native commit, but no native array,
// accessor or thenable may escape the SQL response boundary.
function readPending(
  value: unknown,
  scope: { leaseId: string; jumiaOrderId: string; canonicalId: string }
) {
  if (!value || typeof value !== 'object' || isProxy(value)) return null;
  const nonce = own(value, 'nonce');
  const expiresAt = own(value, 'expiresAt');
  const ids = own(value, 'ticketIds');
  const expected = {
    status: 'pending' as const,
    ...scope,
    nonce,
    expiresAt,
    ticketIds: ids,
  };
  if (
    !matchesAck(value, expected) ||
    !isJumiaOrderUuid(nonce) ||
    typeof expiresAt !== 'number' ||
    !Number.isSafeInteger(expiresAt) ||
    !Array.isArray(ids) ||
    isProxy(ids) ||
    Object.getPrototypeOf(ids) !== Array.prototype ||
    ids.length < 1 ||
    ids.length > 100 ||
    Reflect.ownKeys(ids).length !== ids.length + 1
  )
    return null;
  const ticketIds: (string | null)[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < ids.length; i++) {
    const id = own(ids, String(i));
    if (id !== null) {
      if (
        typeof id !== 'string' ||
        !id.length ||
        id.length > 128 ||
        /[^A-Za-z0-9._~:+/=-]/.test(id) ||
        seen.has(id)
      )
        return null;
      seen.add(id);
    }
    ticketIds.push(id);
  }
  return seen.size
    ? Object.freeze({
        ...expected,
        nonce,
        expiresAt,
        ticketIds: Object.freeze(ticketIds),
      })
    : null;
}

/** Return only fresh trusted data; never expose a native scalar to async
 * Promise resolution before ruling out extra fields such as a `then` hook. */
export function readJumiaExpoAck(
  value: unknown,
  { action, request }: Parameters<ExecuteJumiaExpoSql>[1]
) {
  const negative = 'no-reachable-devices';
  if (action === 'pending' && 'leaseId' in request) {
    const { leaseId, jumiaOrderId, canonicalId } = request;
    return readPending(value, { leaseId, jumiaOrderId, canonicalId });
  }
  if (action === 'tickets' && 'nonce' in request) {
    const expected = { status: 'pending', nonce: request.nonce };
    return matchesAck(value, expected) ? expected : null;
  }
  if (action === 'confirm' && 'outcomes' in request) {
    const expected = {
      status: request.outcomes.includes('ok') ? 'delivered' : negative,
      nonce: request.nonce,
    };
    return matchesAck(value, expected) ? expected : null;
  }
  if (action === 'read' && 'leaseId' in request) {
    const { leaseId, jumiaOrderId, canonicalId } = request;
    const expected = { status: negative, leaseId, jumiaOrderId, canonicalId };
    return matchesAck(value, expected) ? expected : null;
  }
  if ((action === 'bind' || action === 'settle') && 'nonce' in request) {
    const expected = {
      status: action === 'bind' ? 'bound' : negative,
      nonce: request.nonce,
    };
    return matchesAck(value, expected) ? expected : null;
  }
  return null;
}
