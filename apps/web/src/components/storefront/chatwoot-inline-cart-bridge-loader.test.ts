import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  warn: vi.fn(),
}));

vi.mock('@/lib/logger', () => ({
  logger: { info: vi.fn(), warn: mocks.warn, error: vi.fn() },
}));

describe('chatwoot-inline-cart-bridge-loader', () => {
  beforeEach(() => {
    mocks.warn.mockClear();
    vi.resetModules();
  });

  it('deduplicates concurrent preload and load calls into one resolved bridge component', async () => {
    const MockBridge = () => null;
    vi.doMock(
      './ogabassey/components/chat/chatwoot-inline-cart-bridge',
      () => ({
        ChatwootInlineCartBridge: MockBridge,
      })
    );

    const { loadChatwootInlineCartBridge, preloadChatwootInlineCartBridge } =
      await import('./chatwoot-inline-cart-bridge-loader');

    preloadChatwootInlineCartBridge();
    const first = loadChatwootInlineCartBridge();
    const second = loadChatwootInlineCartBridge();

    expect(first).toBe(second);
    await expect(first).resolves.toBe(MockBridge);
    expect(mocks.warn).not.toHaveBeenCalled();
  });

  it('resolves to a no-op component on chunk failure without throwing and allows retry', async () => {
    vi.doMock('./ogabassey/components/chat/chatwoot-inline-cart-bridge', () => {
      throw new Error('bridge chunk failed');
    });

    const { loadChatwootInlineCartBridge } = await import(
      './chatwoot-inline-cart-bridge-loader'
    );

    const FallbackBridge = await loadChatwootInlineCartBridge();
    expect(
      FallbackBridge({
        storeSlug: 'shop',
        widgetOrigin: 'https://support.example.com',
      })
    ).toBeNull();
    expect(mocks.warn).toHaveBeenCalledWith(
      expect.objectContaining({
        message: 'Failed to load ChatwootInlineCartBridge chunk',
        error: expect.any(String),
      })
    );

    const RecoveredBridge = () => null;
    vi.doMock(
      './ogabassey/components/chat/chatwoot-inline-cart-bridge',
      () => ({
        ChatwootInlineCartBridge: RecoveredBridge,
      })
    );

    await expect(loadChatwootInlineCartBridge()).resolves.toBe(RecoveredBridge);
  });
});
