import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/hooks/cart', () => ({
  useCart: () => ({
    addToCart: vi.fn(),
    applyNegotiatedPrice: vi.fn(),
    cart: [],
    setIsCartOpen: vi.fn(),
    setMerchantSlug: vi.fn(),
  }),
}));

import { useOgabasseyChat } from './use-ogabassey-chat';

describe('useOgabasseyChat - welcome message on open', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
  });

  it('adds a welcome message when chat is opened for the first time (standard mode)', async () => {
    const { result } = renderHook(() => useOgabasseyChat({ isSanta: false }));

    act(() => {
      result.current.setIsOpen(true);
    });

    await waitFor(() => {
      expect(result.current.messages.length).toBeGreaterThan(0);
    });

    expect(result.current.messages[0].role).toBe('model');
    expect(result.current.messages[0].text).toBe(
      "Hi! I'm Ekaette, your Ogabassey gadget assistant. Looking for a phone, laptop, swap estimate, or Pay Small Small plan?"
    );
  });

  it('uses tenant-neutral greeting for non-Ogabassey storefronts and respects merchant overrides', async () => {
    const { result: neutralResult } = renderHook(() =>
      useOgabasseyChat({
        isSanta: false,
        merchantName: 'Kola Tech',
        storefrontSlug: 'kola-tech',
      })
    );

    act(() => {
      neutralResult.current.setIsOpen(true);
    });

    await waitFor(() => {
      expect(neutralResult.current.messages.length).toBeGreaterThan(0);
    });

    expect(neutralResult.current.messages[0].text).toBe(
      'Hi! Welcome to Kola Tech. How can I help you find what you need today?'
    );
    expect(neutralResult.current.messages[0].text).not.toContain('Ekaette');
    expect(neutralResult.current.messages[0].text).not.toContain('Ogabassey');

    const { result: namedResult } = renderHook(() =>
      useOgabasseyChat({
        assistantName: 'Ada',
        isSanta: false,
        merchantName: 'Kola Tech',
        storefrontSlug: 'kola-tech',
      })
    );

    act(() => {
      namedResult.current.setIsOpen(true);
    });

    await waitFor(() => {
      expect(namedResult.current.messages.length).toBeGreaterThan(0);
    });

    expect(namedResult.current.messages[0].text).toBe(
      "Hi! I'm Ada, your Kola Tech shopping assistant. How can I help you today?"
    );

    const { result: customGreetingResult } = renderHook(() =>
      useOgabasseyChat({
        greeting: 'Welcome! Ask me about any device.',
        isSanta: false,
        storefrontSlug: 'ogabassey',
      })
    );

    act(() => {
      customGreetingResult.current.setIsOpen(true);
    });

    await waitFor(() => {
      expect(customGreetingResult.current.messages.length).toBeGreaterThan(0);
    });

    expect(customGreetingResult.current.messages[0].text).toBe(
      'Welcome! Ask me about any device.'
    );
  });

  it('adds a santa welcome message when chat is opened in santa mode', async () => {
    const { result } = renderHook(() => useOgabasseyChat({ isSanta: true }));

    act(() => {
      result.current.setIsOpen(true);
    });

    await waitFor(() => {
      expect(result.current.messages.length).toBeGreaterThan(0);
    });

    expect(result.current.messages[0].text).toBe('Ho ho ho! How can Santa help you today?');
  });

  it('clears the proactive message when chat is opened', async () => {
    const { result } = renderHook(() => useOgabasseyChat({ isSanta: false }));

    act(() => {
      result.current.setProactiveMsg('Looking for a new phone?');
    });

    act(() => {
      result.current.setIsOpen(true);
    });

    await waitFor(() => {
      expect(result.current.proactiveMsg).toBeNull();
    });
  });
});

