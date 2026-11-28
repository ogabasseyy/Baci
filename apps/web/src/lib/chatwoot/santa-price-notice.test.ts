import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ binding: vi.fn(), post: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('./chat-auto-reply-config', () => ({
  getChatAutoReplyBinding: mocks.binding,
}));
vi.mock('./chat-auto-reply-client', () => ({
  postAssistantMessage: mocks.post,
}));

import {
  SANTA_PRICE_NOT_APPLIED_NOTICE,
  tellShopperSantaPriceWasNotApplied,
} from './santa-price-notice';

const input = { merchantId: 'm-1', conversationId: 7 };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.binding.mockReturnValue({ inboxId: 1 });
  mocks.post.mockResolvedValue(true);
});

describe('tellShopperSantaPriceWasNotApplied', () => {
  it('says in the chat that the price was not applied and what to do', async () => {
    await tellShopperSantaPriceWasNotApplied(input);

    expect(mocks.post).toHaveBeenCalledWith(
      { inboxId: 1 },
      { conversationId: 7, content: SANTA_PRICE_NOT_APPLIED_NOTICE }
    );
    expect(SANTA_PRICE_NOT_APPLIED_NOTICE).toContain('remove it');
  });

  it('posts nothing when the assistant is not set up for the store', async () => {
    mocks.binding.mockReturnValue(null);

    await tellShopperSantaPriceWasNotApplied(input);

    expect(mocks.post).not.toHaveBeenCalled();
  });

  it('only logs when the chat refuses the message', async () => {
    mocks.post.mockRejectedValue(new Error('engine down'));
    const errors = vi
      .spyOn(console, 'error')
      .mockImplementation(() => undefined);

    await expect(
      tellShopperSantaPriceWasNotApplied(input)
    ).resolves.toBeUndefined();
    expect(errors).toHaveBeenCalled();
    errors.mockRestore();
  });
});
