import {
  MERCHANT_AGENT_CONTRACT_VERSION,
  type ProductDraft,
} from '@baci/shared/contracts';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { LIGHT_COLORS } from '@/constants/theme';

const { apiClientMock, storageUploadMock, getPublicUrlMock, invalidateMock } =
  vi.hoisted(() => ({
    apiClientMock: vi.fn(),
    storageUploadMock: vi.fn(),
    getPublicUrlMock: vi.fn(),
    invalidateMock: vi.fn(),
  }));

vi.mock('@tanstack/react-query', () => ({
  useQueryClient: () => ({ invalidateQueries: invalidateMock }),
}));

vi.mock('@/hooks/useTheme', () => ({
  useTheme: () => ({ colors: LIGHT_COLORS, isDark: false }),
}));

vi.mock('@/lib/api-client', () => ({
  apiClient: apiClientMock,
}));

vi.mock('expo-image-picker', () => ({
  requestCameraPermissionsAsync: vi.fn(),
  requestMediaLibraryPermissionsAsync: vi.fn(),
  launchCameraAsync: vi.fn(),
  launchImageLibraryAsync: vi.fn(),
}));

vi.mock('@/lib/upload/readUploadBytes', () => ({
  readUploadBytes: vi.fn(async () => new ArrayBuffer(8)),
}));

vi.mock('@/lib/supabase', () => ({
  supabase: {
    storage: {
      from: () => ({
        upload: storageUploadMock,
        getPublicUrl: getPublicUrlMock,
      }),
    },
  },
}));

vi.mock('expo-crypto', () => ({
  randomUUID: () => '66666666-6666-4666-8666-666666666666',
}));

vi.mock('expo-router', () => ({
  router: { push: vi.fn() },
}));

import { clearPersistedAgentDrafts } from '@/lib/agent-draft-storage';
import { EditableDraftProductCard } from './EditableDraftProductCard';

const DRAFT: ProductDraft = {
  contractVersion: MERCHANT_AGENT_CONTRACT_VERSION,
  name: 'Snap Wireless Earbuds',
  description: 'Compact ANC earbuds',
  price: 35000,
  stockQuantity: 10,
  manageStock: true,
  lowStockThreshold: 5,
  condition: 'new',
  status: 'draft',
  currency: 'NGN',
  hasPhotoAttached: true,
  trackingMode: 'count',
};

describe('EditableDraftProductCard deterministic photo reuse', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    clearPersistedAgentDrafts();
    storageUploadMock.mockResolvedValue({ error: null });
    getPublicUrlMock.mockReturnValue({
      data: {
        publicUrl:
          'https://test.supabase.co/storage/v1/object/public/media/m1/products/agent-66666666-6666-4666-8666-666666666666.jpg',
      },
    });
  });

  it('reuses cached Storage upload URL on retry after lost create-product response (1 upload total)', async () => {
    apiClientMock
      .mockRejectedValueOnce(new Error('Lost network response after commit'))
      .mockResolvedValueOnce({
        outcome: 'replay',
        productId: 'f7777777-7777-4777-8777-777777777777',
        name: 'Snap Wireless Earbuds',
        slug: 'snap-wireless-earbuds',
        status: 'draft',
        price: 35000,
        stock: 10,
      });

    render(
      <EditableDraftProductCard
        attachedPhoto={{
          uri: 'file:///tmp/snap.jpg',
          mediaType: 'image/jpeg',
          dataUrl: 'data:image/jpeg;base64,AAAA',
          fileName: 'snap.jpg',
        }}
        draft={DRAFT}
        merchantId="m1"
        onDismissSheet={vi.fn()}
      />
    );

    // The web Pressable updates its disabled handler in a passive effect.
    // Commit the lost response and that effect before pressing Retry.
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Create Product' }));
    });
    expect(apiClientMock).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Lost network response after commit')).toBeTruthy();

    await act(async () => {
      fireEvent.click(
        screen.getByRole('button', { name: 'Retry Create Product' })
      );
    });
    expect(apiClientMock).toHaveBeenCalledTimes(2);
    expect(screen.getByText(/Snap Wireless Earbuds saved/)).toBeTruthy();

    // Exactly ONE storage.upload call across both attempts!
    expect(storageUploadMock).toHaveBeenCalledTimes(1);
    expect(storageUploadMock.mock.calls[0]?.[0]).toBe(
      'm1/products/agent-66666666-6666-4666-8666-666666666666.jpg'
    );

    const firstBody = JSON.parse(
      apiClientMock.mock.calls[0]?.[1]?.body as string
    );
    const secondBody = JSON.parse(
      apiClientMock.mock.calls[1]?.[1]?.body as string
    );
    expect(secondBody.idempotencyKey).toBe(firstBody.idempotencyKey);
    expect(secondBody.imageUrls).toEqual(firstBody.imageUrls);
    expect(secondBody.imageUrls).toHaveLength(1);
  });

  it('rejects fractional stock input instead of truncating with parseInt', () => {
    render(
      <EditableDraftProductCard
        attachedPhoto={null}
        draft={DRAFT}
        merchantId="m1"
        onDismissSheet={vi.fn()}
      />
    );

    const stockInput = screen.getByPlaceholderText('Stock qty');
    fireEvent.change(stockInput, { target: { value: '12.5' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create Product' }));

    expect(apiClientMock).not.toHaveBeenCalled();
    expect(
      screen.getByText('Enter a valid product name, price, and stock quantity.')
    ).toBeTruthy();
  });

  it('allows an already-frozen photo submission to retry after remount without reattaching the photo', async () => {
    const { saveAgentDraftState } = await import('@/lib/agent-draft-storage');
    const draftKey = 'product:frozen-photo-retry';
    const frozenPayload = JSON.stringify({
      idempotencyKey: 'idem-frozen-1',
      name: 'Frozen Photo Item',
      description: 'Desc',
      price: 5000,
      compareAtPrice: null,
      costPrice: null,
      stockQuantity: 2,
      manageStock: true,
      lowStockThreshold: 1,
      sku: null,
      brand: null,
      status: 'draft',
      imageUrls: ['https://cdn.example.com/frozen.jpg'],
    });
    saveAgentDraftState('merchant-1', draftKey, {
      idempotencyKey: 'idem-frozen-1',
      submittedPayload: frozenPayload,
    });
    apiClientMock.mockResolvedValueOnce({
      productId: 'prod-frozen',
      name: 'Frozen Photo Item',
      slug: 'frozen-photo-item',
      status: 'draft',
      price: 5000,
      stock: 2,
    });

    render(
      <EditableDraftProductCard
        draft={{
          ...DRAFT,
          name: 'Frozen Photo Item',
          hasPhotoAttached: true,
        }}
        draftKey={draftKey}
        merchantId="merchant-1"
        attachedPhoto={null}
        onDismissSheet={vi.fn()}
      />
    );

    expect(screen.getByDisplayValue('5000')).toBeTruthy();
    fireEvent.click(
      screen.getByRole('button', { name: 'Retry Create Product' })
    );

    await waitFor(() => {
      expect(apiClientMock).toHaveBeenCalledWith(
        '/api/merchant/agent/actions/create-product',
        expect.objectContaining({
          method: 'POST',
          body: frozenPayload,
        })
      );
    });
    expect(storageUploadMock).not.toHaveBeenCalled();
  });
});
