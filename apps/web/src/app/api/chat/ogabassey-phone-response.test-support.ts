import { beforeEach, vi } from 'vitest';
import type { AgenticChatTenant } from '@/lib/agentic/agentic-chat-tenant';

// Supply the planner decision independently of the transport's short test deadline.
const planner = vi.hoisted(() => vi.fn());
vi.mock('@/lib/ekaette-shopping/request-shopping-decision', () => ({
  requestShoppingDecision: planner,
}));
export const decision = planner;
export function phoneRead(model?: string) {
  return {
    admitted: true,
    plan: {
      intent: model ? 'lookup' : 'recheck',
      priority: 'price',
      budget: null,
      ...(model
        ? {
            targets: [
              {
                model,
                anchor: 'named',
                storage: [],
                colors: [],
                conditions: [],
              },
            ],
          }
        : { targets: [], selectionIndex: 0, readAnchor: 'saved' }),
    },
  };
}
beforeEach(() => {
  decision.mockReset().mockResolvedValue(phoneRead('iphone 11'));
});
export const tenant = {
  merchantId: 'merchant-1',
  merchantSlug: 'ogabassey',
  currencyCode: 'NGN',
} as AgenticChatTenant;
export const messages = [
  { role: 'user' as const, content: 'How much is the iPhone 11?' },
];
