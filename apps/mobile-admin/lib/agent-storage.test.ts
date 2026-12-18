import type { UIMessage } from 'ai';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { storeMap } = vi.hoisted(() => ({
  storeMap: new Map<string, string>(),
}));

vi.mock('@/lib/storage', () => ({
  storage: {
    getString: vi.fn((key: string) => storeMap.get(key)),
    set: vi.fn((key: string, value: string) => {
      storeMap.set(key, value);
    }),
    remove: vi.fn((key: string) => {
      storeMap.delete(key);
    }),
    getAllKeys: vi.fn(() => Array.from(storeMap.keys())),
  },
}));

import {
  clearPersistedAgentMessages,
  loadPersistedAgentMessages,
  sanitizeAgentMessagesForStorage,
  savePersistedAgentMessages,
} from './agent-storage';

describe('agent-storage', () => {
  beforeEach(() => {
    storeMap.clear();
  });

  it('scrubs data:image payloads and sensitive DVA/account keys before persisting', () => {
    const messages = [
      {
        id: 'm1',
        role: 'user',
        parts: [
          { type: 'text', text: 'Create listing' },
          { type: 'file', url: 'data:image/jpeg;base64,abc123' },
        ],
      },
      {
        id: 'm2',
        role: 'assistant',
        parts: [
          {
            type: 'tool-getOrderDetails',
            output: {
              orderNumber: 'ORD-1',
              accountNumber: '0123456789',
              dvaSummary: { bankName: 'Wema' },
            },
          },
        ],
      },
    ] as unknown as UIMessage[];

    const sanitized = sanitizeAgentMessagesForStorage(messages);
    expect(sanitized[0]?.parts).toHaveLength(1);
    const toolPart = sanitized[1]?.parts[0] as unknown as {
      output: Record<string, unknown>;
    };
    expect(toolPart.output.accountNumber).toBe('[redacted]');
    expect(toolPart.output.dvaSummary).toBe('[redacted]');
    expect(toolPart.output.orderNumber).toBe('ORD-1');
  });

  it('saves, loads, handles corrupt JSON, and clears persisted history', () => {
    const msgs = [
      { id: '1', role: 'user', parts: [{ type: 'text', text: 'Hi' }] },
    ] as UIMessage[];

    savePersistedAgentMessages('scope-a', msgs);
    expect(loadPersistedAgentMessages('scope-a')).toHaveLength(1);

    storeMap.set('baci-merchant-agent-history:corrupt', 'not-json');
    expect(loadPersistedAgentMessages('corrupt')).toEqual([]);

    clearPersistedAgentMessages('scope-a');
    expect(loadPersistedAgentMessages('scope-a')).toEqual([]);
  });
});
