import { vi } from 'vitest';
import type { useOgabasseyChat } from './use-ogabassey-chat';

export type MockOgabasseyChat = ReturnType<typeof useOgabasseyChat>;

export function createMockOgabasseyChat(
  overrides: Partial<MockOgabasseyChat> = {}
): MockOgabasseyChat {
  return {
    isOpen: false,
    setIsOpen: vi.fn(),
    messages: [],
    choose: vi.fn(),
    input: '',
    setInput: vi.fn(),
    isLoading: false,
    supportOffline: false,
    leaveSupport: vi.fn(),
    proactiveMsg: null,
    setProactiveMsg: vi.fn(),
    messagesEndRef: { current: null },
    handleSend: vi.fn(),
    handleSubmit: vi.fn(),
    handleAddSantaWishToCart: vi.fn(),
    ...overrides,
  };
}
