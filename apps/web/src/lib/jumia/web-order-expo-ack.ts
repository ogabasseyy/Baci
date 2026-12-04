import 'server-only';
import { isProxy } from 'node:util/types';
import type { ExecuteJumiaExpoSql } from './web-order-expo-settlement';

// A decoded PostgreSQL jsonb object cannot carry executable field access,
// inherited data or proxy traps. Never read an untrusted property directly.
function matchesAck(
  value: unknown,
  expected: Readonly<Record<string, string>>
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

/** Return only fresh trusted data; never expose a native scalar to async
 * Promise resolution before ruling out extra fields such as a `then` hook. */
export function readJumiaExpoAck(
  value: unknown,
  { action, request }: Parameters<ExecuteJumiaExpoSql>[1]
) {
  const negative = 'no-reachable-devices';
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
