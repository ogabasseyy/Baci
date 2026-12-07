import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Product } from '@/lib/products';
import {
  AssuranceOptOutModal,
  selectProtectiveAccessories,
} from './AssuranceOptOutModal';

const buildProduct = (overrides: Partial<Product>): Product =>
  ({
    id: 'prod-1',
    name: 'Generic Product',
    description: '',
    status: 'active',
    price: 15_000,
    manage_stock: true,
    stock: 5,
    image: 'https://cdn.ogabassey.com/item.jpg',
    imageLarge: 'https://cdn.ogabassey.com/item.jpg',
    imageHint: 'accessory',
    brand: 'Ogabassey',
    gtin: '',
    mpn: '',
    category: 'Accessories',
    ...overrides,
  }) as Product;

describe('selectProtectiveAccessories', () => {
  it('ranks screen guards, tempered glass, and cases first and caps at 3 in-stock items', () => {
    const picked = selectProtectiveAccessories([
      buildProduct({ id: 'usb', name: 'USB-C Fast Cable', price: 8_000 }),
      buildProduct({
        id: 'oos',
        name: 'Out of Stock Tempered Glass',
        stock: 0,
      }),
      buildProduct({
        id: 'variant-guard',
        name: 'Variant Tempered Glass',
        price: 12_000,
        has_variants: true,
      }),
      buildProduct({
        id: 'glass',
        name: 'iPhone 16 Pro Tempered Glass Screen Protector',
        price: 12_000,
      }),
      buildProduct({
        id: 'case',
        name: 'MagSafe Silicone Protective Case',
        price: 18_000,
      }),
      buildProduct({
        id: 'pouch',
        name: 'Leather Pouch Sleeve',
        price: 14_000,
      }),
    ]);

    expect(picked.map((p) => p.id)).toEqual(['glass', 'case', 'pouch']);
  });
});

describe('AssuranceOptOutModal', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('warns on screen & liquid damage, offers up to 3 protective accessories, and wires keep/add/opt-out CTAs', async () => {
    const guard = buildProduct({
      id: 'guard-1',
      name: 'Privacy Screen Guard',
      price: 10_000,
    });
    const charger = buildProduct({
      id: 'charger-1',
      name: '30W Charger',
      price: 25_000,
    });

    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ products: [charger, guard] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    );

    const onKeep = vi.fn();
    const onConfirm = vi.fn();
    const onAdd = vi.fn();

    render(
      <AssuranceOptOutModal
        isOpen
        itemName="iPhone 16 Pro"
        merchantId="merchant-1"
        existingCartProductIds={[]}
        onKeepAssurance={onKeep}
        onConfirmOptOut={onConfirm}
        onAddAccessory={onAdd}
      />
    );

    expect(
      screen.getByText(/Lose Screen & Liquid Damage Coverage\?/i)
    ).toBeInTheDocument();
    expect(screen.getByText(/iPhone 16 Pro/)).toBeInTheDocument();

    await waitFor(() => {
      expect(screen.getByText('Privacy Screen Guard')).toBeInTheDocument();
    });

    expect(fetchMock).toHaveBeenCalledWith(
      '/api/storefront/products?merchant_id=merchant-1&category=accessories&limit=12',
      expect.objectContaining({ signal: expect.any(AbortSignal) })
    );

    const addButtons = screen.getAllByRole('button', { name: /add/i });
    fireEvent.click(addButtons[0]);
    expect(onAdd).toHaveBeenCalledWith(guard);

    fireEvent.click(
      screen.getByRole('button', { name: /Keep Ogabassey Assurance/i })
    );
    expect(onKeep).toHaveBeenCalledTimes(1);

    fireEvent.click(
      screen.getByRole('button', { name: /Remove Protection Anyway/i })
    );
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });
});
