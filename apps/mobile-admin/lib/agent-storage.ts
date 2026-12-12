import type { UIMessage } from 'ai';
import {
  clearPersistedAgentDrafts,
  registerAgentDraftStorageBackend,
} from '@/lib/agent-draft-storage';
import { storage } from '@/lib/storage';

registerAgentDraftStorageBackend(storage);

const AGENT_STORAGE_PREFIX = 'baci-merchant-agent-history:';
const MAX_PERSISTED_MESSAGES = 24;

const SENSITIVE_KEYS = new Set([
  'accountNumber',
  'account_number',
  'dvaSummary',
  'dva_summary',
  'virtualAccount',
]);

function scrubSensitiveValue(value: unknown): unknown {
  if (value === null || value === undefined) return value;
  if (typeof value === 'string') {
    if (value.startsWith('data:image/')) {
      return '[photo omitted]';
    }
    return value;
  }
  if (Array.isArray(value)) {
    return value.map(scrubSensitiveValue);
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(
      value as Record<string, unknown>
    )) {
      out[key] = SENSITIVE_KEYS.has(key)
        ? '[redacted]'
        : scrubSensitiveValue(entry);
    }
    return out;
  }
  return value;
}

export function sanitizeAgentMessagesForStorage(
  messages: readonly UIMessage[]
): UIMessage[] {
  return messages.slice(-MAX_PERSISTED_MESSAGES).map((msg) => ({
    ...msg,
    parts: (msg.parts ?? [])
      .filter((part) => {
        if (part.type !== 'file') return true;
        const url =
          'url' in part && typeof part.url === 'string' ? part.url : '';
        return !url.startsWith('data:');
      })
      .map((part) => scrubSensitiveValue(part) as UIMessage['parts'][number]),
  }));
}

const VALID_ROLES = new Set(['system', 'user', 'assistant']);

function isValidPersistedMessage(value: unknown): value is UIMessage {
  if (!value || typeof value !== 'object') return false;
  const record = value as Record<string, unknown>;
  if (typeof record.id !== 'string' || record.id.length === 0) return false;
  if (typeof record.role !== 'string' || !VALID_ROLES.has(record.role)) {
    return false;
  }
  if (!Array.isArray(record.parts)) return false;
  return record.parts.every(
    (part) =>
      Boolean(part) &&
      typeof part === 'object' &&
      typeof (part as Record<string, unknown>).type === 'string'
  );
}

export function loadPersistedAgentMessages(scopeKey: string): UIMessage[] {
  try {
    const raw = storage.getString(`${AGENT_STORAGE_PREFIX}${scopeKey}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    const valid = parsed.filter(isValidPersistedMessage);
    return valid.length === parsed.length ? valid : [];
  } catch {
    return [];
  }
}

export function savePersistedAgentMessages(
  scopeKey: string,
  messages: readonly UIMessage[]
): void {
  try {
    const sanitized = sanitizeAgentMessagesForStorage(messages);
    storage.set(
      `${AGENT_STORAGE_PREFIX}${scopeKey}`,
      JSON.stringify(sanitized)
    );
  } catch {
    // Non-fatal persistence failure
  }
}

export function clearPersistedAgentMessages(scopeKey?: string | null): void {
  try {
    if (scopeKey) {
      storage.remove(`${AGENT_STORAGE_PREFIX}${scopeKey}`);
      return;
    }
    clearPersistedAgentDrafts();
    const keys = storage.getAllKeys();
    for (const key of keys) {
      if (key.startsWith(AGENT_STORAGE_PREFIX)) {
        storage.remove(key);
      }
    }
  } catch {
    // Non-fatal storage cleanup error
  }
}
