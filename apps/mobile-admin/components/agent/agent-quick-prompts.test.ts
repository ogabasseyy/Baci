import { describe, expect, it } from 'vitest';
import {
  getQuickPromptsForScreen,
  getSearchPlaceholderForScreen,
} from './agent-quick-prompts';

describe('agent-quick-prompts', () => {
  it('returns screen-specific quick prompts and falls back to home prompts', () => {
    expect(getQuickPromptsForScreen('orders').map((p) => p.id)).toContain(
      'pending-orders'
    );
    expect(
      getQuickPromptsForScreen('product_detail').map((p) => p.id)
    ).toContain('restock');
    expect(getQuickPromptsForScreen(undefined)).toEqual(
      getQuickPromptsForScreen('home')
    );
  });

  it('returns screen-specific search placeholders and a default fallback', () => {
    expect(getSearchPlaceholderForScreen('products')).toContain('stock');
    expect(getSearchPlaceholderForScreen(undefined)).toBe(
      'Ask Baci anything...'
    );
  });
});
