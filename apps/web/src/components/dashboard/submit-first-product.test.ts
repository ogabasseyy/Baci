import { beforeEach, describe, expect, it, vi } from 'vitest';
import { submitFirstProduct } from './submit-first-product';

const { mockDeleteUploadedImage, mockFetchWithCsrf, mockUploadImage } =
  vi.hoisted(() => ({
    mockDeleteUploadedImage: vi.fn(),
    mockFetchWithCsrf: vi.fn(),
    mockUploadImage: vi.fn(),
  }));

vi.mock('@/lib/api-client', () => ({
  fetchWithCsrf: mockFetchWithCsrf,
}));

vi.mock('@/lib/delete-uploaded-image', () => ({
  deleteUploadedImage: mockDeleteUploadedImage,
}));

vi.mock('@/lib/storage', () => ({
  uploadImage: mockUploadImage,
}));

describe('submitFirstProduct', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockDeleteUploadedImage.mockResolvedValue(undefined);
  });

  it('rejects blank names, non-positive prices, and invalid stock before calling the API', async () => {
    await expect(
      submitFirstProduct({
        merchantId: 'merchant-1',
        name: '  ',
        priceText: '5000',
        stockText: '5',
        description: '',
        category: '',
        brand: '',
        photoDataUrl: null,
      })
    ).rejects.toThrow('Please enter a product name.');

    await expect(
      submitFirstProduct({
        merchantId: 'merchant-1',
        name: 'Dress',
        priceText: '0',
        stockText: '5',
        description: '',
        category: '',
        brand: '',
        photoDataUrl: null,
      })
    ).rejects.toThrow('Please enter a valid price greater than 0.');

    await expect(
      submitFirstProduct({
        merchantId: 'merchant-1',
        name: 'Dress',
        priceText: '5000',
        stockText: '',
        description: '',
        category: '',
        brand: '',
        photoDataUrl: null,
      })
    ).rejects.toThrow('Please enter a valid stock quantity (0 or more).');

    await expect(
      submitFirstProduct({
        merchantId: 'merchant-1',
        name: 'Dress',
        priceText: '5000',
        stockText: '-2',
        description: '',
        category: '',
        brand: '',
        photoDataUrl: null,
      })
    ).rejects.toThrow('Please enter a valid stock quantity (0 or more).');

    expect(mockFetchWithCsrf).not.toHaveBeenCalled();
  });

  it('uploads an optional photo and creates an active product scoped to merchantId', async () => {
    mockUploadImage.mockResolvedValue(
      'https://cdn.example.com/storage/v1/object/public/images/photo.png'
    );
    mockFetchWithCsrf.mockResolvedValue({
      ok: true,
      json: async () => ({ id: 'prod-1' }),
    });

    const createdName = await submitFirstProduct({
      merchantId: 'merchant-42',
      name: '  Ankara Dress  ',
      priceText: '18,500',
      stockText: '3',
      description: 'Hand-printed.',
      category: 'Dresses',
      brand: '',
      businessName: 'Kemi Style',
      photoDataUrl: 'data:image/png;base64,abc',
    });

    expect(createdName).toBe('Ankara Dress');
    expect(mockUploadImage).toHaveBeenCalledWith('data:image/png;base64,abc');
    const requestInit = mockFetchWithCsrf.mock.calls[0]?.[1] as RequestInit;
    expect(requestInit.headers).toEqual({
      'x-baci-merchant-id': 'merchant-42',
    });
    const body = JSON.parse(requestInit.body as string);
    expect(body).toMatchObject({
      name: 'Ankara Dress',
      price: 18500,
      stock: 3,
      manage_stock: true,
      status: 'active',
      brand: 'Kemi Style',
      images: [
        {
          url: 'https://cdn.example.com/storage/v1/object/public/images/photo.png',
          alt: 'Ankara Dress',
          order: 0,
        },
      ],
    });
    expect(mockDeleteUploadedImage).not.toHaveBeenCalled();
  });

  it('deletes the uploaded photo when product creation returns an error response', async () => {
    const uploadedUrl =
      'https://cdn.example.com/storage/v1/object/public/images/orphan.png';
    mockUploadImage.mockResolvedValue(uploadedUrl);
    mockFetchWithCsrf.mockResolvedValue({
      ok: false,
      json: async () => ({ error: 'A product with this name already exists.' }),
    });

    await expect(
      submitFirstProduct({
        merchantId: 'merchant-42',
        name: 'Ankara Dress',
        priceText: '0.99',
        stockText: '0',
        description: '',
        category: '',
        brand: '',
        photoDataUrl: 'data:image/png;base64,abc',
      })
    ).rejects.toThrow('A product with this name already exists.');

    expect(mockDeleteUploadedImage).toHaveBeenCalledWith(uploadedUrl);
  });

  it('deletes the uploaded photo when product creation throws a network error', async () => {
    const uploadedUrl =
      'https://cdn.example.com/storage/v1/object/public/images/orphan-net.png';
    mockUploadImage.mockResolvedValue(uploadedUrl);
    mockFetchWithCsrf.mockRejectedValue(new Error('Network offline'));

    await expect(
      submitFirstProduct({
        merchantId: 'merchant-42',
        name: 'Ankara Dress',
        priceText: '12.50',
        stockText: '4',
        description: '',
        category: '',
        brand: '',
        photoDataUrl: 'data:image/png;base64,abc',
      })
    ).rejects.toThrow('Network offline');

    expect(mockDeleteUploadedImage).toHaveBeenCalledWith(uploadedUrl);
  });
});
