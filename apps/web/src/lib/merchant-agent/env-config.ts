import { env } from '@/env';

function assertServerOnly(varName: string): void {
  if (typeof window !== 'undefined') {
    throw new Error(`${varName} cannot be accessed on the client`);
  }
}

function parseEnvBoolean(raw: string): boolean {
  const normalized = raw.trim().toLowerCase();
  return normalized === 'true' || normalized === '1' || normalized === 'yes';
}

export function isMerchantAgentPilotEnabled(): boolean {
  assertServerOnly('MERCHANT_AGENT_PILOT_ENABLED');
  const raw = process.env.MERCHANT_AGENT_PILOT_ENABLED?.trim();
  if (raw !== undefined && raw !== '') {
    return parseEnvBoolean(raw);
  }
  return env?.MERCHANT_AGENT_PILOT_ENABLED === true;
}

export function getMerchantAgentPilotMerchantIds(): ReadonlySet<string> {
  assertServerOnly('MERCHANT_AGENT_PILOT_MERCHANT_IDS');
  const raw =
    process.env.MERCHANT_AGENT_PILOT_MERCHANT_IDS?.trim() ??
    env?.MERCHANT_AGENT_PILOT_MERCHANT_IDS ??
    '';
  const ids = raw
    .split(',')
    .map((entry) => entry.trim().toLowerCase())
    .filter((entry) => entry.length > 0);
  return new Set(ids);
}

export function isMerchantAgentPilotMerchantAllowed(
  merchantId: string
): boolean {
  if (!isMerchantAgentPilotEnabled()) return false;
  const normalized = merchantId.trim().toLowerCase();
  if (!normalized) return false;
  return getMerchantAgentPilotMerchantIds().has(normalized);
}

export function getMerchantAgentRpcSecret(): string | undefined {
  assertServerOnly('MERCHANT_AGENT_RPC_SECRET');
  const value =
    process.env.MERCHANT_AGENT_RPC_SECRET?.trim() ||
    env?.MERCHANT_AGENT_RPC_SECRET;
  if (!value || value.length < 32) return undefined;
  return value;
}

export function getMerchantAgentOpenAiModel(): string | undefined {
  assertServerOnly('MERCHANT_AGENT_OPENAI_MODEL');
  return (
    process.env.MERCHANT_AGENT_OPENAI_MODEL?.trim() ||
    env?.MERCHANT_AGENT_OPENAI_MODEL
  );
}

export function getMerchantAgentOpenAiFallbackModel(): string | undefined {
  assertServerOnly('MERCHANT_AGENT_OPENAI_FALLBACK_MODEL');
  return (
    process.env.MERCHANT_AGENT_OPENAI_FALLBACK_MODEL?.trim() ||
    env?.MERCHANT_AGENT_OPENAI_FALLBACK_MODEL
  );
}
