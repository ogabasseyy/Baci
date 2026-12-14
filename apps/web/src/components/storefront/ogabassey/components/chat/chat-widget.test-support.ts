import { vi } from 'vitest';
import type { useOgabasseyChat } from './use-ogabassey-chat';
type ChatState = ReturnType<typeof useOgabasseyChat>;
export function makeChatState(overrides: Partial<ChatState> = {}): ChatState {
 return {
    isOpen: false,
    setIsOpen: vi.fn(),
    messages: [],
    input: '',
    setInput: vi.fn(),
    isLoading: false,
    proactiveMsg: null,
    setProactiveMsg: vi.fn(),
    messagesEndRef: { current: null },
    choose: vi.fn(),
    handleSend: vi.fn(),
    handleSubmit: vi.fn(),
    handleAddSantaWishToCart: vi.fn(),
 ...overrides,
 };
}
