import { describe, expect, it } from 'vitest';
import { getCartItemConditionBadge } from './cart-item-condition-badge';

describe('getCartItemConditionBadge', () => {
  it('defaults to Nigerian electronics condition display labels with themed badge classes', () => {
    expect(getCartItemConditionBadge({ condition: 'new' })).toEqual({
      label: 'Brand New',
      badgeClassName: 'bg-store-background-text text-store-background',
    });
    expect(
      getCartItemConditionBadge({ variantAttributes: { condition: 'open_box' } })
    ).toEqual({
      label: 'Open Box',
      badgeClassName: 'bg-store-primary text-store-primary-text',
    });
    expect(getCartItemConditionBadge({ condition: 'used' })).toEqual({
      label: 'Tested UK Used',
      badgeClassName: 'bg-store-background-text/80 text-store-background',
    });
    expect(getCartItemConditionBadge({})).toBeNull();
  });

  it('supports standard condition display labels for generic merchants', () => {
    expect(getCartItemConditionBadge({ condition: 'new' }, 'standard')).toEqual(
      {
        label: 'New',
        badgeClassName: 'bg-store-background-text text-store-background',
      }
    );
    expect(
      getCartItemConditionBadge(
        { variantAttributes: { condition: 'open_box' } },
        'standard'
      )
    ).toEqual({
      label: 'Open Box',
      badgeClassName: 'bg-store-primary text-store-primary-text',
    });
    expect(
      getCartItemConditionBadge({ condition: 'used' }, 'standard')
    ).toEqual({
      label: 'Used',
      badgeClassName: 'bg-store-background-text/80 text-store-background',
    });
  });
});
