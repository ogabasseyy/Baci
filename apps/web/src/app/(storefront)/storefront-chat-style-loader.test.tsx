import { render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mockChatCssImport = vi.hoisted(() => {
  const state = {
    load: vi.fn(),
  };

  return {
    factory: () => {
      state.load();
      return {};
    },
    state,
  };
});

vi.mock('@/app/(storefront)/storefront-chat.css', mockChatCssImport.factory);

import { StorefrontChatStyleLoader } from './storefront-chat-style-loader';

describe('StorefrontChatStyleLoader', () => {
  beforeEach(() => {
    mockChatCssImport.state.load.mockClear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('keeps the launcher out of document flow until its stylesheet settles', async () => {
    const { container, findByRole } = render(
      <StorefrontChatStyleLoader>
        <button type="button">Chat</button>
      </StorefrontChatStyleLoader>
    );

    expect(container).toBeEmptyDOMElement();
    expect(await findByRole('button')).toBeVisible();
    await waitFor(() => {
      expect(mockChatCssImport.state.load).toHaveBeenCalledOnce();
    });
  });
});
