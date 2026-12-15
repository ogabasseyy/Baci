import { expect, it, vi } from 'vitest';
import { toCartSelection } from '@/components/storefront/ogabassey/components/chat/direct-cart-selection';
import { variants } from '@/components/storefront/ogabassey/components/chat/direct-option.test-support';
import { verifiedCartReceipt } from './cart-types';
import { gateAddToCart } from './gate-add-to-cart';
import { buildCommand } from './shared-cart-hook-support';
import { product } from './shared-cart-provisioning.test-support';
import { initialSharedCartState } from './shared-cart-state';

it('retains the local receipt through validation without changing the command or persisted selection', () => {
  const confirm = vi.fn();
  const plain = toCartSelection(variants[2]);
  const gated = gateAddToCart(
    product({ has_variants: true }),
    toCartSelection(variants[2], confirm)
  );
  if (!gated?.options) throw Error('add was rejected');
  expect(gated.options[verifiedCartReceipt]).toBe(confirm);
  expect(JSON.stringify(gated.options)).toBe(JSON.stringify(plain));
  const command = (options: typeof gated.options) =>
    buildCommand(
      {
        kind: 'add',
        product: gated.product,
        options,
        quantity: 1,
        tempId: 'local',
      },
      initialSharedCartState
    );
  expect(command(gated.options)).toMatchObject({
    type: 'add',
    item: { variantId: variants[2].id },
  });
  expect(command(gated.options)).toStrictEqual(command(plain));
  expect(confirm).not.toHaveBeenCalled();
});
