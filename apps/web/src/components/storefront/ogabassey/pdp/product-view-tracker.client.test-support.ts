import { afterEach, beforeEach, vi } from 'vitest';

const { mockUseMerchantSafe, mockWaitForLcpWindowEnd } = vi.hoisted(() => ({
  mockUseMerchantSafe: vi.fn(),
  mockWaitForLcpWindowEnd: vi.fn<() => Promise<void>>(() => Promise.resolve()),
}));

vi.mock('@/lib/posthog/wait-for-lcp', () => ({
  waitForLcpWindowEnd: mockWaitForLcpWindowEnd,
}));

vi.mock('@/hooks/use-merchant-client', () => ({
  useMerchantSafe: mockUseMerchantSafe,
}));

const productView = vi.fn();
const loadTracker = vi.fn(
  async () => ({ trackEvent: { productView } }) as never
);

beforeEach(() => {
  productView.mockClear();
  loadTracker.mockClear();
  mockWaitForLcpWindowEnd.mockReset();
  mockWaitForLcpWindowEnd.mockImplementation(() => Promise.resolve());
  mockUseMerchantSafe.mockReturnValue({
    merchant: { id: 'merchant-1', country: 'NG', payout_currency: null },
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  Reflect.deleteProperty(document, 'prerendering');
  window.history.replaceState(null, '', '/');
});

export {
  loadTracker,
  mockUseMerchantSafe,
  mockWaitForLcpWindowEnd,
  productView,
};
