import { act, renderHook } from '@testing-library/react';
import type { ChangeEvent, FormEvent } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useFirstProductBridge } from './use-first-product-bridge';

const {
  mockAutofillProductDetails,
  mockReadProductPhotoFile,
  mockSubmitFirstProduct,
} = vi.hoisted(() => ({
  mockAutofillProductDetails: vi.fn(),
  mockReadProductPhotoFile: vi.fn(),
  mockSubmitFirstProduct: vi.fn(),
}));

vi.mock('@/ai/flows/autofill-product-details', () => ({
  autofillProductDetails: mockAutofillProductDetails,
}));

vi.mock('./read-product-photo-file', () => ({
  readProductPhotoFile: mockReadProductPhotoFile,
}));

vi.mock('./submit-first-product', () => ({
  submitFirstProduct: mockSubmitFirstProduct,
}));

function makeSubmitEvent(): FormEvent<HTMLFormElement> {
  return { preventDefault: vi.fn() } as unknown as FormEvent<HTMLFormElement>;
}

function makeFileEvent(file: File): ChangeEvent<HTMLInputElement> {
  return {
    target: { files: [file], value: 'C:\\fakepath\\file' },
  } as unknown as ChangeEvent<HTMLInputElement>;
}

describe('useFirstProductBridge', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('ignores stale AI autofill responses when the merchant edits the product name while pending', async () => {
    let resolveAutofill!: (value: {
      details: {
        suggestedName: string;
        description: string;
        category: string;
        brand: string;
      };
    }) => void;
    mockAutofillProductDetails.mockReturnValue(
      new Promise((resolve) => {
        resolveAutofill = resolve;
      })
    );

    const { result } = renderHook(() =>
      useFirstProductBridge({
        merchantId: 'merchant-1',
        businessName: 'Kemi Style',
        businessType: 'fashion',
        country: 'NG',
        onDismiss: vi.fn(),
        onProductCreated: vi.fn(),
      })
    );

    act(() => result.current.setName('ankara dress'));
    let pendingAutofill!: Promise<void>;
    act(() => {
      pendingAutofill = result.current.handleAutofill();
    });

    act(() => {
      result.current.setName('Silk Scarf');
      result.current.setDescription('Hand-rolled silk scarf.');
    });

    resolveAutofill({
      details: {
        suggestedName: 'Ankara Maxi Dress',
        description: 'Breathable hand-printed Ankara maxi dress.',
        category: 'Dresses',
        brand: 'Kemi Style',
      },
    });
    await act(async () => {
      await pendingAutofill;
    });

    expect(result.current.name).toBe('Silk Scarf');
    expect(result.current.description).toBe('Hand-rolled silk scarf.');
    expect(result.current.isAutofilling).toBe(false);
  });

  it('preserves a manual description edit made while AI autofill is pending', async () => {
    let resolveAutofill!: (value: {
      details: {
        suggestedName: string;
        description: string;
        category: string;
        brand: string;
      };
    }) => void;
    mockAutofillProductDetails.mockReturnValue(
      new Promise((resolve) => {
        resolveAutofill = resolve;
      })
    );

    const { result } = renderHook(() =>
      useFirstProductBridge({
        merchantId: 'merchant-1',
        businessName: 'Kemi Style',
        businessType: 'fashion',
        country: 'NG',
        onDismiss: vi.fn(),
        onProductCreated: vi.fn(),
      })
    );

    act(() => result.current.setName('ankara dress'));
    let pendingAutofill!: Promise<void>;
    act(() => {
      pendingAutofill = result.current.handleAutofill();
    });
    act(() => result.current.setDescription('Custom merchant copy.'));

    resolveAutofill({
      details: {
        suggestedName: 'Ankara Maxi Dress',
        description: 'AI generated copy.',
        category: 'Dresses',
        brand: 'Kemi Style',
      },
    });
    await act(async () => {
      await pendingAutofill;
    });

    expect(result.current.name).toBe('Ankara Maxi Dress');
    expect(result.current.description).toBe('Custom merchant copy.');
  });

  it('blocks submission while a photo is reading and clears the previous photo when a replacement fails', async () => {
    let resolvePhoto!: (value: string) => void;
    mockReadProductPhotoFile.mockReturnValueOnce(
      new Promise((resolve) => {
        resolvePhoto = resolve;
      })
    );

    const { result } = renderHook(() =>
      useFirstProductBridge({
        merchantId: 'merchant-1',
        onDismiss: vi.fn(),
        onProductCreated: vi.fn(),
      })
    );

    const firstFile = new File(['abc'], 'first.png', { type: 'image/png' });
    let pendingRead!: Promise<void>;
    act(() => {
      pendingRead = result.current.handlePhotoChange(makeFileEvent(firstFile));
    });

    expect(result.current.isReadingPhoto).toBe(true);
    await act(async () => {
      await result.current.handleSubmit(makeSubmitEvent());
    });
    expect(mockSubmitFirstProduct).not.toHaveBeenCalled();

    resolvePhoto('data:image/png;base64,VALID');
    await act(async () => {
      await pendingRead;
    });
    expect(result.current.isReadingPhoto).toBe(false);
    expect(result.current.photoDataUrl).toBe('data:image/png;base64,VALID');

    mockReadProductPhotoFile.mockRejectedValueOnce(
      new Error('Please choose an image file (PNG, JPG, or WebP).')
    );
    const badEvent = makeFileEvent(
      new File(['bad'], 'notes.txt', { type: 'text/plain' })
    );
    await act(async () => {
      await result.current.handlePhotoChange(badEvent);
    });

    expect(result.current.photoDataUrl).toBeNull();
    expect(badEvent.target.value).toBe('');
    expect(result.current.errorMessage).toContain(
      'Please choose an image file'
    );
  });

  it('prevents dismissal while publication is in flight and surfaces submit errors', async () => {
    let rejectSubmit!: (error: Error) => void;
    mockSubmitFirstProduct.mockReturnValueOnce(
      new Promise((_resolve, reject) => {
        rejectSubmit = reject;
      })
    );
    const onDismiss = vi.fn();

    const { result } = renderHook(() =>
      useFirstProductBridge({
        merchantId: 'merchant-1',
        onDismiss,
        onProductCreated: vi.fn(),
      })
    );

    let pendingSubmit!: Promise<void>;
    act(() => {
      pendingSubmit = result.current.handleSubmit(makeSubmitEvent());
    });

    expect(result.current.isSubmitting).toBe(true);
    act(() => result.current.handleDismiss());
    expect(onDismiss).not.toHaveBeenCalled();

    rejectSubmit(new Error('Duplicate product name'));
    await act(async () => {
      await pendingSubmit;
    });

    expect(result.current.isSubmitting).toBe(false);
    expect(result.current.errorMessage).toBe('Duplicate product name');
  });

  it('clears AI-generated category and brand when the merchant edits the product name after AI Fill', async () => {
    mockAutofillProductDetails.mockResolvedValueOnce({
      details: {
        suggestedName: 'iPhone 15 Pro',
        description: 'Flagship phone.',
        category: 'Smartphones',
        brand: 'Apple',
      },
    });
    mockSubmitFirstProduct.mockResolvedValueOnce('Ankara Tote Bag');

    const { result } = renderHook(() =>
      useFirstProductBridge({
        merchantId: 'merchant-1',
        businessName: 'Kemi Style',
        onDismiss: vi.fn(),
        onProductCreated: vi.fn(),
      })
    );

    act(() => result.current.setName('iphone 15'));
    await act(async () => {
      await result.current.handleAutofill();
    });
    act(() => {
      result.current.setName('Ankara Tote Bag');
      result.current.setPrice('15000');
      result.current.setStock('3');
    });
    await act(async () => {
      await result.current.handleSubmit(makeSubmitEvent());
    });

    expect(mockSubmitFirstProduct).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'Ankara Tote Bag',
        category: '',
        brand: 'Kemi Style',
      })
    );
  });
});
