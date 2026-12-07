import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import Colors from '@/constants/Colors';
import AssuranceOptOutModal, {
  type StorefrontAccessoryProduct,
  selectProtectiveAccessories,
} from './AssuranceOptOutModal';

const formatPrice = (amount: number) =>
  `₦${new Intl.NumberFormat('en-NG').format(amount)}`;

describe('selectProtectiveAccessories', () => {
  it('prioritizes screen guards and cases, excludes out-of-stock, and limits to 3', () => {
    const items: StorefrontAccessoryProduct[] = [
      { id: 'cable', name: 'USB-C Cable', price: 7_500 },
      {
        id: 'oos',
        name: 'Out of Stock Screen Protector',
        price: 10_000,
        manage_stock: true,
        stock: 0,
      },
      { id: 'glass', name: 'Tempered Glass Guard', price: 11_000 },
      { id: 'case', name: 'Clear Protective Case', price: 15_000 },
      { id: 'sleeve', name: 'Laptop Protective Sleeve', price: 22_000 },
    ];

    expect(selectProtectiveAccessories(items).map((p) => p.id)).toEqual([
      'glass',
      'case',
      'sleeve',
    ]);
  });
});

describe('AssuranceOptOutModal', () => {
  beforeEach(() => {
    jest.restoreAllMocks();
  });

  it('warns about losing screen & liquid damage protection, offers accessories, and wires actions', async () => {
    const screenGuard: StorefrontAccessoryProduct = {
      id: 'guard-1',
      name: 'Privacy Screen Guard',
      price: 10_000,
    };

    globalThis.fetch = jest.fn(async () => ({
      ok: true,
      json: async () => ({ products: [screenGuard] }),
    })) as unknown as typeof fetch;

    const onKeepAssurance = jest.fn();
    const onConfirmOptOut = jest.fn();
    const onAddAccessory = jest.fn();

    render(
      <AssuranceOptOutModal
        visible
        itemName="iPhone 16 Pro"
        existingCartProductIds={[]}
        formatPrice={formatPrice}
        onKeepAssurance={onKeepAssurance}
        onConfirmOptOut={onConfirmOptOut}
        onAddAccessory={onAddAccessory}
        colors={Colors.light}
      />
    );

    expect(
      screen.getByText('Lose Screen & Liquid Damage Coverage?')
    ).toBeTruthy();

    await waitFor(() => {
      expect(screen.getByText('Privacy Screen Guard')).toBeTruthy();
    });

    fireEvent.press(
      screen.getByRole('button', { name: 'Add Privacy Screen Guard' })
    );
    expect(onAddAccessory).toHaveBeenCalledWith(screenGuard);

    fireEvent.press(
      screen.getByRole('button', { name: 'Keep Ogabassey Assurance' })
    );
    expect(onKeepAssurance).toHaveBeenCalledTimes(1);

    fireEvent.press(
      screen.getByRole('button', { name: 'Remove Protection Anyway' })
    );
    expect(onConfirmOptOut).toHaveBeenCalledTimes(1);
  });
});
