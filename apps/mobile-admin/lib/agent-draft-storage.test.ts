import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  type AgentDraftStorageBackend,
  clearPersistedAgentDrafts,
  loadOrCreateAgentDraftState,
  registerAgentDraftStorageBackend,
  saveAgentDraftState,
} from './agent-draft-storage';

function createMockBackend(initial: Record<string, string> = {}) {
  const map = new Map(Object.entries(initial));
  const backend: AgentDraftStorageBackend = {
    getString: vi.fn((key: string) => map.get(key)),
    set: vi.fn((key: string, value: string) => {
      map.set(key, value);
    }),
    remove: vi.fn((key: string) => {
      map.delete(key);
    }),
    getAllKeys: vi.fn(() => Array.from(map.keys())),
  };
  return { backend, map };
}

describe('agent-draft-storage', () => {
  beforeEach(() => {
    registerAgentDraftStorageBackend(null);
    clearPersistedAgentDrafts();
  });

  it('restores persisted draft identity and result from persistent backend across cold mounts', () => {
    const { backend } = createMockBackend({
      'baci-merchant-agent-draft:m-1:tool-1': JSON.stringify({
        idempotencyKey: 'persisted-key-1',
        submittedPayload: '{"idempotencyKey":"persisted-key-1"}',
        result: { orderId: 'ord-1' },
      }),
    });
    registerAgentDraftStorageBackend(backend);

    const state = loadOrCreateAgentDraftState<{ orderId: string }>(
      'm-1',
      'tool-1',
      () => 'fresh-key-should-not-be-used'
    );

    expect(state.idempotencyKey).toBe('persisted-key-1');
    expect(state.result).toEqual({ orderId: 'ord-1' });
  });

  it('recovers cleanly from corrupt JSON entries and storage write failures', () => {
    const { backend } = createMockBackend({
      'baci-merchant-agent-draft:m-1:corrupt': '{bad json',
    });
    (backend.set as ReturnType<typeof vi.fn>).mockImplementation(() => {
      throw new Error('disk full');
    });
    registerAgentDraftStorageBackend(backend);

    const state = loadOrCreateAgentDraftState('m-1', 'corrupt', () => 'new-k');
    expect(state.idempotencyKey).toBe('new-k');

    expect(() =>
      saveAgentDraftState('m-1', 'corrupt', { idempotencyKey: 'new-k' })
    ).not.toThrow();
  });

  it('clears only draft keys from persistent backend', () => {
    const { backend, map } = createMockBackend({
      'baci-merchant-agent-draft:m-1:k1': '{"idempotencyKey":"k1"}',
      'unrelated-key': 'keep',
    });
    registerAgentDraftStorageBackend(backend);

    clearPersistedAgentDrafts();

    expect(map.has('baci-merchant-agent-draft:m-1:k1')).toBe(false);
    expect(map.get('unrelated-key')).toBe('keep');
  });
});
