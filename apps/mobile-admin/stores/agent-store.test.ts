import type { UIMessage } from 'ai';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { backingStore } = vi.hoisted(() => ({
  backingStore: new Map<string, string>(),
}));

vi.mock('@/lib/storage', () => ({
  storage: {
    getString: (k: string) => backingStore.get(k),
    set: (k: string, v: string) => backingStore.set(k, v),
    remove: (k: string) => backingStore.delete(k),
    getAllKeys: () => Array.from(backingStore.keys()),
  },
}));

import {
  clearPersistedAgentMessages,
  loadPersistedAgentMessages,
  sanitizeAgentMessagesForStorage,
  savePersistedAgentMessages,
} from '@/lib/agent-storage';
import { registerAgentStorageClearer, useAgentStore } from './agent-store';

describe('agent-store persistence and isolation', () => {
  beforeEach(() => {
    backingStore.clear();
    registerAgentStorageClearer(() => clearPersistedAgentMessages());
    useAgentStore.getState().reset();
  });

  it('strips inline base64 data URLs and redacts DVA/bank account numbers before MMKV write', () => {
    const messages = [
      {
        id: 'u1',
        role: 'user',
        parts: [
          { type: 'text', text: 'Snap this' },
          {
            type: 'file',
            mediaType: 'image/jpeg',
            url: 'data:image/jpeg;base64,SECRETPHOTO',
          },
        ],
      },
      {
        id: 'a1',
        role: 'assistant',
        parts: [
          {
            type: 'tool-sendPaymentReminder',
            state: 'output-available',
            output: {
              dvaSummary: { accountNumber: '0123456789', bankName: 'Kuda' },
              orderNumber: 'ORD-1',
            },
          },
        ],
      },
    ] as unknown as UIMessage[];

    const sanitized = sanitizeAgentMessagesForStorage(messages);
    const json = JSON.stringify(sanitized);

    expect(json).not.toContain('SECRETPHOTO');
    expect(json).not.toContain('0123456789');
    expect(json).toContain('ORD-1');
  });

  it('isolates history per merchantId:userId scope and wipes all scopes on reset()', () => {
    const msgA: UIMessage[] = [
      { id: 'a', role: 'user', parts: [{ type: 'text', text: 'Merchant A' }] },
    ];
    const msgB: UIMessage[] = [
      { id: 'b', role: 'user', parts: [{ type: 'text', text: 'Merchant B' }] },
    ];

    savePersistedAgentMessages('mA:u1', msgA);
    savePersistedAgentMessages('mB:u2', msgB);

    expect(loadPersistedAgentMessages('mA:u1')).toHaveLength(1);
    expect(loadPersistedAgentMessages('mB:u2')).toHaveLength(1);
    expect(loadPersistedAgentMessages('mA:u1')[0]?.id).toBe('a');

    useAgentStore.getState().setOpen(true);
    useAgentStore.getState().reset();

    expect(useAgentStore.getState().isOpen).toBe(false);
    expect(loadPersistedAgentMessages('mA:u1')).toEqual([]);
    expect(loadPersistedAgentMessages('mB:u2')).toEqual([]);
  });
});
