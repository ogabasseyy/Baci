import { vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  rpc: vi.fn().mockResolvedValue({ count: 0, data: [], error: null }),
  handleSearchProducts: vi.fn(),
  handleGetProductDetails: vi.fn(),
  handleCreateVirtualAccount: vi.fn(),
  handleCheckPaymentStatus: vi.fn(),
  handleCancelOrder: vi.fn(),
  handleGetRecommendations: vi.fn(),
  handleAddToCart: vi.fn(),
}));

vi.mock('@/ai/chat-tool-handlers', () => mocks);
vi.mock('@/lib/supabase/public', () => ({
  createPublicClient: () => ({ rpc: mocks.rpc }),
}));
vi.mock('@/ai/chat-order-cancellation', () => ({
  handleCancelOrder: mocks.handleCancelOrder,
}));

import { createAiSdkAgenticChatTools as createAiSdkAgenticChatToolsImpl } from '@/app/api/chat/chat-tool-runtime';
export const createAiSdkAgenticChatTools = createAiSdkAgenticChatToolsImpl;

export { mocks };
