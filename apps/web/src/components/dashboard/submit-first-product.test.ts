import { beforeEach, describe, expect, it, vi } from 'vitest';
import { submitFirstProduct } from './submit-first-product';

const { mockFetchWithCsrf, mockUploadImage } = vi.hoisted(() => ({
  mockFetchWithCsrf: vi.fn(),
  mockUploadImage: vi.fn(),
}));

vi.mock('@/lib/api-client', () => ({
  fetchWithCsrf: mockFetchWithCsrf,
}));

vi.mock('@/lib/storage', () => ({
  uploadImage: mockUploadImage,
}));

describe('submitFirstProduct', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('rejects blank names and non-positive prices before calling the API', async () => {
    await expect(
      submitFirstProduct({
        name: '  ',
        priceText: '5000',
        description: '',
        category: '',
        brand: '',
        photoDataUrl: null,
      })
    ).rejects.toThrow('Please enter a product name.');

    await expect(
      submitFirstProduct({
        name: 'Dress',
        priceText: '0',
        description: '',
        category: '',
        brand: '',
        photoDataUrl: null,
      })
    ).rejects.toThrow('Please enter a valid price greater than 0.');

    expect(mockFetchWithCsrf).not.toHaveBeenCalled();
  });

  it('uploads an optional photo and creates an active product via CSRF POST', async () => {
    mockUploadImage.mockResolvedValue('https://cdn.example.com/photo.png');
    mockFetchWithCsrf.mockResolvedValue({
      ok: true,
      json: async () => ({ id: 'prod-1' }),
    });

    const createdName = await submitFirstProduct({
      name: '  Ankara Dress  ',
      priceText: '18,500',
      description: 'Hand-printed.',
      category: 'Dresses',
      brand: '',
      businessName: 'Kemi Style',
      photoDataUrl: 'data:image/png;base64,abc',
    });

    expect(createdName).toBe('Ankara Dress');
    expect(mockUploadImage).toHaveBeenCalledWith('data:image/png;base64,abc');
    const body = JSON.parse(
      (mockFetchWithCsrf.mock.calls[0]?.[1] as RequestInit).body as string
    );
    expect(body).toMatchObject({
      name: 'Ankara Dress',
      price: 18500,
      status: 'active',
      brand: 'Kemi Style',
      images: [
        {
          url: 'https://cdn.example.com/photo.png',
          alt: 'Ankara Dress',
          order: 0,
        },
      ],
    });
  });
});
