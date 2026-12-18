import { createHash, createHmac, randomUUID } from 'node:crypto';
import { getMerchantAgentRpcSecret } from './env-config';

const PROOF_VERSION = 'merchant-agent-rpc-proof:v1' as const;
const PROOF_SCOPE = 'merchant_agent_phase1' as const;

export type MerchantAgentProofAction =
  | 'create_approval'
  | 'execute_db_approval'
  | 'reject_approval'
  | 'begin_reminder'
  | 'mark_reminder_dispatched'
  | 'complete_reminder'
  | 'create_order'
  | 'create_product'
  | 'gateway_reserve_spend'
  | 'gateway_reconcile_spend'
  | 'gateway_emit_outbox'
  | 'gateway_claim_approval'
  | 'gateway_finalize_approval';

export interface MerchantAgentServerProof {
  version: typeof PROOF_VERSION;
  scope: typeof PROOF_SCOPE;
  action: MerchantAgentProofAction;
  merchant_id: string;
  user_id: string;
  proof_id: string;
  issued_at: string;
  payload_hash: string;
  signature: string;
}

export class MerchantAgentConfigError extends Error {
  constructor(message = 'MERCHANT_AGENT_RPC_SECRET is not configured') {
    super(message);
    this.name = 'MerchantAgentConfigError';
  }
}

/**
 * Deterministic canonical JSON matching PostgreSQL `private.canonical_jsonb(jsonb)`:
 * sorted object keys (UTF-16/codepoint byte order), preserved array order,
 * compact separators, and explicit rejection of non-JSON values (`undefined`, `NaN`).
 */
export function canonicalizeMerchantAgentJson(
  value: unknown,
  path = '$',
  seen = new WeakSet<object>()
): string {
  if (value === null) return 'null';
  if (value === undefined) {
    throw new Error(`Unsupported undefined value in proof payload at ${path}`);
  }
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw new Error(`Non-finite number in proof payload at ${path}`);
    }
    return Object.is(value, -0) ? '0' : JSON.stringify(value);
  }
  if (typeof value === 'string') return JSON.stringify(value);
  if (Array.isArray(value)) {
    if (seen.has(value)) {
      throw new Error(`Circular reference in proof payload at ${path}`);
    }
    seen.add(value);
    const serialized = `[${value
      .map((item, idx) =>
        canonicalizeMerchantAgentJson(item, `${path}[${idx}]`, seen)
      )
      .join(',')}]`;
    seen.delete(value);
    return serialized;
  }
  if (typeof value === 'object') {
    if (seen.has(value)) {
      throw new Error(`Circular reference in proof payload at ${path}`);
    }
    seen.add(value);
    const record = value as Record<string, unknown>;
    const keys = Object.keys(record).sort((a, b) =>
      a < b ? -1 : a > b ? 1 : 0
    );
    const entries: string[] = [];
    for (const key of keys) {
      const entryValue = record[key];
      if (entryValue === undefined) {
        continue;
      }
      entries.push(
        `${JSON.stringify(key)}:${canonicalizeMerchantAgentJson(
          entryValue,
          `${path}.${key}`,
          seen
        )}`
      );
    }
    seen.delete(value);
    return `{${entries.join(',')}}`;
  }
  throw new Error(`Unsupported value type in proof payload at ${path}`);
}

export function hashMerchantAgentPayload(payload: unknown): string {
  const canonical = canonicalizeMerchantAgentJson(payload);
  return createHash('sha256').update(canonical, 'utf8').digest('hex');
}

export function formatUtcTimestampForProof(date: Date): string {
  return date.toISOString();
}

export function signMerchantAgentServerProof(input: {
  action: MerchantAgentProofAction;
  merchantId: string;
  userId: string;
  payload: unknown;
  now?: Date;
  secret?: string;
}): MerchantAgentServerProof {
  const secret = (input.secret ?? getMerchantAgentRpcSecret())?.trim();
  if (!secret || secret.length < 32) {
    throw new MerchantAgentConfigError();
  }

  const issuedAt = (input.now ?? new Date()).toISOString();
  const payloadHash = hashMerchantAgentPayload(input.payload);
  const canonical = [
    PROOF_VERSION,
    PROOF_SCOPE,
    input.action,
    input.merchantId,
    input.userId,
    issuedAt,
    payloadHash,
  ].join('\n');

  const signature = createHmac('sha256', secret)
    .update(canonical, 'utf8')
    .digest('hex');

  return {
    version: PROOF_VERSION,
    scope: PROOF_SCOPE,
    action: input.action,
    merchant_id: input.merchantId,
    user_id: input.userId,
    proof_id: randomUUID(),
    issued_at: issuedAt,
    payload_hash: payloadHash,
    signature,
  };
}
