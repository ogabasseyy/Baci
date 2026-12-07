import type { AgentScreenId } from '@baci/shared/contracts';

export interface AgentQuickPrompt {
  id: string;
  label: string;
  prompt: string;
}

const PROMPTS_BY_SCREEN: Record<AgentScreenId, AgentQuickPrompt[]> = {
  home: [
    {
      id: 'briefing',
      label: 'Daily briefing',
      prompt: 'Give me my daily store briefing.',
    },
    {
      id: 'failed',
      label: 'Failed checkouts',
      prompt: 'Show recent unpaid and failed checkouts I should follow up on.',
    },
    {
      id: 'low-stock',
      label: 'Low stock',
      prompt: 'Show my low stock products.',
    },
  ],
  orders: [
    {
      id: 'pending-orders',
      label: 'Pending orders',
      prompt: 'List my pending orders.',
    },
    {
      id: 'unpaid-orders',
      label: 'Unpaid orders',
      prompt: 'Show unpaid orders and who owes a balance.',
    },
    {
      id: 'draft-order',
      label: 'Draft manual order',
      prompt: 'Help me draft a new manual order.',
    },
  ],
  order_detail: [
    {
      id: 'inspect-order',
      label: 'Summarize order',
      prompt: 'Inspect the current order and suggest the next step.',
    },
    {
      id: 'remind-order',
      label: 'Send reminder',
      prompt: 'Propose sending a payment reminder for the current order.',
    },
    {
      id: 'self-fulfill',
      label: 'Self-fulfill',
      prompt: 'Propose self-fulfilling the current order.',
    },
  ],
  products: [
    {
      id: 'low-stock-products',
      label: 'Low stock',
      prompt: 'Which products are running low on stock?',
    },
    {
      id: 'snap-to-list',
      label: 'Snap to list',
      prompt: 'I want to list a new product from a photo.',
    },
    {
      id: 'draft-product',
      label: 'Create product',
      prompt: 'Help me draft a new product listing.',
    },
  ],
  product_detail: [
    {
      id: 'check-stock',
      label: 'Check stock',
      prompt: 'Check the stock and tracking mode of this product.',
    },
    {
      id: 'update-price',
      label: 'Update price',
      prompt: 'I want to update the price of this product.',
    },
    {
      id: 'restock',
      label: 'Restock +5',
      prompt: 'Propose adding 5 units of stock to this product.',
    },
  ],
};

const PLACEHOLDER_BY_SCREEN: Record<AgentScreenId, string> = {
  home: 'Ask Baci about sales, orders, or stock...',
  orders: 'Ask Baci about orders or reminders...',
  order_detail: 'Ask Baci about this order...',
  products: 'Ask Baci about stock or snap a product...',
  product_detail: 'Ask Baci about this product...',
};

export function getQuickPromptsForScreen(
  screen: AgentScreenId | undefined
): AgentQuickPrompt[] {
  return PROMPTS_BY_SCREEN[screen ?? 'home'];
}

export function getSearchPlaceholderForScreen(
  screen: AgentScreenId | undefined
): string {
  return screen ? PLACEHOLDER_BY_SCREEN[screen] : 'Ask Baci anything...';
}
