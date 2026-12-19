import { vi } from 'vitest';
import type { AgenticChatTenant } from '@/lib/agentic/agentic-chat-tenant';
import { tryChatwootPhoneShopping as tryChatwootPhoneShoppingImpl } from './try-chatwoot-phone-shopping';
export const tryChatwootPhoneShopping = tryChatwootPhoneShoppingImpl;

const mock = vi.hoisted(() => ({ run: vi.fn() }));
vi.mock('./orchestrate-shopping-turn', () => ({
  orchestrateShoppingTurn: mock.run,
}));
const tenant = {
  merchantId: 'merchant-1',
  merchantSlug: 'ogabassey',
  currencyCode: 'NGN',
} as AgenticChatTenant;
const state = {
  version: 1 as const,
  targets: [{ model: 'iphone 15', storage: [256], colors: [], conditions: [] }],
  budget: null,
};

export { mock, state, tenant };
