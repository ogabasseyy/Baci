// @vitest-environment jsdom

import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useProductsPageActions } from './use-products-page-actions';

const { apiPost } = vi.hoisted(() => ({ apiPost: vi.fn() }));
vi.mock('@/lib/api-client', () => ({ apiPost }));
const args = () => ({
  products: [],
  toast: vi.fn(),
  updateMerchant: vi.fn(),
  setWorkflowStep: vi.fn(),
  setAiResponse: vi.fn(),
  setSearchTerm: vi.fn(),
});

describe('useProductsPageActions', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('does not expose the retired Jumia product import action', () => {
    const { result } = renderHook(() => useProductsPageActions(args()));

    expect(result.current).not.toHaveProperty('handleJumiaImport');
    expect(apiPost).not.toHaveBeenCalled();
  });

  it('still calls the bulk-publish endpoint and handles a failed request', async () => {
    const options = args();
    apiPost.mockRejectedValueOnce(new Error('Bulk publish failed'));
    const { result } = renderHook(() => useProductsPageActions(options));

    await act(async () => {
      await result.current.handleBulkPublish();
    });

    expect(apiPost).toHaveBeenCalledExactlyOnceWith(
      '/api/products/bulk-publish'
    );
    expect(options.toast).toHaveBeenCalledWith({
      title: 'Error',
      description: 'Failed to bulk publish products',
      variant: 'destructive',
    });
  });
});
