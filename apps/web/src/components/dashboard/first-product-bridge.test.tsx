import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FirstProductBridge } from './first-product-bridge';

const {
  mockAutofillProductDetails,
  mockDeleteUploadedImage,
  mockFetchWithCsrf,
  mockUploadImage,
} = vi.hoisted(() => ({
  mockAutofillProductDetails: vi.fn(),
  mockDeleteUploadedImage: vi.fn(),
  mockFetchWithCsrf: vi.fn(),
  mockUploadImage: vi.fn(),
}));

vi.mock('next/link', () => ({
  default: ({
    children,
    href,
    ...props
  }: {
    children: React.ReactNode;
    href: string;
  }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

vi.mock('@/ai/flows/autofill-product-details', () => ({
  autofillProductDetails: mockAutofillProductDetails,
}));

vi.mock('@/lib/api-client', () => ({
  fetchWithCsrf: mockFetchWithCsrf,
}));

vi.mock('@/lib/storage', () => ({
  deleteUploadedImage: mockDeleteUploadedImage,
  uploadImage: mockUploadImage,
}));

describe('FirstProductBridge', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('uses AI Fill to populate standardized title and description', async () => {
    mockAutofillProductDetails.mockResolvedValue({
      details: {
        suggestedName: 'Ankara Maxi Dress',
        description: 'Breathable hand-printed Ankara maxi dress.',
        category: 'Dresses',
        brand: 'Kemi Style',
      },
    });

    render(
      <FirstProductBridge
        businessName="Kemi Style"
        businessType="fashion"
        country="NG"
        merchantId="merchant-1"
        onDismiss={vi.fn()}
        onProductCreated={vi.fn()}
      />
    );

    fireEvent.change(screen.getByLabelText('Product name'), {
      target: { value: 'ankara dress' },
    });
    fireEvent.click(screen.getByRole('button', { name: /AI Fill/i }));

    await waitFor(() => {
      expect(mockAutofillProductDetails).toHaveBeenCalledWith({
        productName: 'ankara dress',
        businessType: 'fashion',
      });
    });

    expect(screen.getByLabelText('Product name')).toHaveValue(
      'Ankara Maxi Dress'
    );
    expect(screen.getByLabelText('Short description (optional)')).toHaveValue(
      'Breathable hand-printed Ankara maxi dress.'
    );
  });

  it('ignores stale AI Fill responses when the merchant edits the product name while pending', async () => {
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

    render(
      <FirstProductBridge
        businessName="Kemi Style"
        businessType="fashion"
        country="NG"
        merchantId="merchant-1"
        onDismiss={vi.fn()}
        onProductCreated={vi.fn()}
      />
    );

    fireEvent.change(screen.getByLabelText('Product name'), {
      target: { value: 'ankara dress' },
    });
    fireEvent.click(screen.getByRole('button', { name: /AI Fill/i }));

    fireEvent.change(screen.getByLabelText('Product name'), {
      target: { value: 'Silk Scarf' },
    });
    fireEvent.change(screen.getByLabelText('Short description (optional)'), {
      target: { value: 'Hand-rolled silk scarf.' },
    });

    resolveAutofill({
      details: {
        suggestedName: 'Ankara Maxi Dress',
        description: 'Breathable hand-printed Ankara maxi dress.',
        category: 'Dresses',
        brand: 'Kemi Style',
      },
    });

    await waitFor(() => {
      expect(
        screen.getByRole('button', { name: /AI Fill/i })
      ).not.toBeDisabled();
    });

    expect(screen.getByLabelText('Product name')).toHaveValue('Silk Scarf');
    expect(screen.getByLabelText('Short description (optional)')).toHaveValue(
      'Hand-rolled silk scarf.'
    );
  });

  it('preserves a manual description edit made while AI Fill is pending', async () => {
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

    render(
      <FirstProductBridge
        businessName="Kemi Style"
        businessType="fashion"
        country="NG"
        merchantId="merchant-1"
        onDismiss={vi.fn()}
        onProductCreated={vi.fn()}
      />
    );

    fireEvent.change(screen.getByLabelText('Product name'), {
      target: { value: 'ankara dress' },
    });
    fireEvent.click(screen.getByRole('button', { name: /AI Fill/i }));

    fireEvent.change(screen.getByLabelText('Short description (optional)'), {
      target: { value: 'Custom merchant copy.' },
    });

    resolveAutofill({
      details: {
        suggestedName: 'Ankara Maxi Dress',
        description: 'AI generated copy.',
        category: 'Dresses',
        brand: 'Kemi Style',
      },
    });

    await waitFor(() => {
      expect(screen.getByLabelText('Product name')).toHaveValue(
        'Ankara Maxi Dress'
      );
    });
    expect(screen.getByLabelText('Short description (optional)')).toHaveValue(
      'Custom merchant copy.'
    );
  });

  it('publishes the first active product via CSRF-protected API and notifies parent', async () => {
    const onProductCreated = vi.fn();
    mockFetchWithCsrf.mockResolvedValue({
      ok: true,
      json: async () => ({ id: 'prod-1' }),
    });

    render(
      <FirstProductBridge
        businessName="Kemi Style"
        businessType="fashion"
        country="NG"
        merchantId="merchant-1"
        onDismiss={vi.fn()}
        onProductCreated={onProductCreated}
      />
    );

    fireEvent.change(screen.getByLabelText('Product name'), {
      target: { value: 'Linen Shirt' },
    });
    fireEvent.change(screen.getByLabelText(/Price/), {
      target: { value: '18500' },
    });
    fireEvent.change(screen.getByLabelText('Stock'), {
      target: { value: '5' },
    });
    fireEvent.click(
      screen.getByRole('button', { name: /Publish First Product/i })
    );

    await waitFor(() => {
      expect(mockFetchWithCsrf).toHaveBeenCalledWith(
        '/api/products',
        expect.objectContaining({
          method: 'POST',
          headers: { 'x-baci-merchant-id': 'merchant-1' },
        })
      );
    });

    const requestBody = JSON.parse(
      (mockFetchWithCsrf.mock.calls[0]?.[1] as RequestInit).body as string
    );
    expect(requestBody).toMatchObject({
      name: 'Linen Shirt',
      price: 18500,
      status: 'active',
      stock: 5,
      manage_stock: true,
      brand: 'Kemi Style',
    });
    expect(onProductCreated).toHaveBeenCalledTimes(1);
    expect(
      screen.getByText(/Linen Shirt.*is now live in your catalog/i)
    ).toBeInTheDocument();
  });

  it('allows fractional prices below one unit and disables dismissal while submitting', async () => {
    let resolveRequest!: (value: {
      ok: boolean;
      json: () => Promise<{ id: string }>;
    }) => void;
    mockFetchWithCsrf.mockReturnValue(
      new Promise((resolve) => {
        resolveRequest = resolve;
      })
    );
    const onDismiss = vi.fn();

    render(
      <FirstProductBridge
        businessName="Kemi Style"
        country="US"
        merchantId="merchant-1"
        onDismiss={onDismiss}
        onProductCreated={vi.fn()}
      />
    );

    const priceInput = screen.getByLabelText(/Price/);
    expect(priceInput).toHaveAttribute('min', '0.01');

    fireEvent.change(screen.getByLabelText('Product name'), {
      target: { value: 'Sticker Pack' },
    });
    fireEvent.change(priceInput, {
      target: { value: '0.99' },
    });
    fireEvent.change(screen.getByLabelText('Stock'), {
      target: { value: '12' },
    });
    fireEvent.click(
      screen.getByRole('button', { name: /Publish First Product/i })
    );

    expect(
      screen.getByRole('button', {
        name: /Dismiss first product quick start/i,
      })
    ).toBeDisabled();
    expect(
      screen.getByRole('button', { name: /Skip for now/i })
    ).toBeDisabled();

    fireEvent.click(
      screen.getByRole('button', {
        name: /Dismiss first product quick start/i,
      })
    );
    expect(onDismiss).not.toHaveBeenCalled();

    resolveRequest({ ok: true, json: async () => ({ id: 'prod-2' }) });
    expect(
      await screen.findByText(/Sticker Pack.*is now live in your catalog/i)
    ).toBeInTheDocument();
  });

  it('clears the previous photo when a replacement file fails validation', async () => {
    const originalFileReader = globalThis.FileReader;
    class MockFileReader {
      result: string | null = 'data:image/png;base64,VALID';
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      readAsDataURL() {
        this.onload?.();
      }
    }
    vi.stubGlobal('FileReader', MockFileReader);

    try {
      render(
        <FirstProductBridge
          businessName="Kemi Style"
          country="NG"
          merchantId="merchant-1"
          onDismiss={vi.fn()}
          onProductCreated={vi.fn()}
        />
      );

      const fileInput = screen.getByLabelText('Photo (optional)');
      const validFile = new File(['abc'], 'first.png', { type: 'image/png' });
      fireEvent.change(fileInput, { target: { files: [validFile] } });

      expect(
        await screen.findByText(/Photo ready \(change\)/i)
      ).toBeInTheDocument();

      const invalidFile = new File(['not-an-image'], 'notes.txt', {
        type: 'text/plain',
      });
      fireEvent.change(fileInput, { target: { files: [invalidFile] } });

      expect(await screen.findByRole('alert')).toHaveTextContent(
        /Please choose an image file/i
      );
      expect(screen.getByText(/Upload photo/i)).toBeInTheDocument();
    } finally {
      vi.stubGlobal('FileReader', originalFileReader);
    }
  });

  it('surfaces an accessible alert when the API returns an error', async () => {
    mockFetchWithCsrf.mockResolvedValue({
      ok: false,
      json: async () => ({ error: 'Validation failed' }),
    });

    render(
      <FirstProductBridge
        businessName="Kemi Style"
        country="NG"
        merchantId="merchant-1"
        onDismiss={vi.fn()}
        onProductCreated={vi.fn()}
      />
    );

    fireEvent.change(screen.getByLabelText('Product name'), {
      target: { value: 'Linen Shirt' },
    });
    fireEvent.change(screen.getByLabelText(/Price/), {
      target: { value: '18500' },
    });
    fireEvent.change(screen.getByLabelText('Stock'), {
      target: { value: '2' },
    });
    fireEvent.click(
      screen.getByRole('button', { name: /Publish First Product/i })
    );

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Validation failed'
    );
  });

  it('calls onDismiss when skipped', () => {
    const onDismiss = vi.fn();

    render(
      <FirstProductBridge
        businessName="Kemi Style"
        country="NG"
        merchantId="merchant-1"
        onDismiss={onDismiss}
        onProductCreated={vi.fn()}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: /Skip for now/i }));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });
});
