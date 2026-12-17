import { describe, expect, it } from 'vitest';
import { reviewableItems } from './reviewable-items';

const item = {
  id: 'line',
  product_id: 'phone',
  price: 10,
  quantity: 1,
  name: 'Phone',
  product_image: '/phone.png',
};
const order = {
  id: 'order',
  created_at: '2026-11-05',
  shipping_status: 'delivered',
  payment_status: 'paid',
  items: [item],
};
describe('reviewableItems', () => {
  it('offers each paid, delivered product once with the matching photo', () => {
    expect(reviewableItems([order, order], [])).toEqual([
      {
        ...item,
        image: item.product_image,
        orderDate: order.created_at,
        orderId: order.id,
      },
    ]);
  });
  it('excludes rated, unpaid, undelivered, and missing products', () => {
    expect(reviewableItems([order], [{ product_id: item.product_id }])).toEqual(
      []
    );
    expect(
      reviewableItems(
        [
          { ...order, payment_status: 'unpaid' },
          { ...order, shipping_status: 'pending' },
          { ...order, items: [{ ...item, product_id: '' }] },
        ],
        []
      )
    ).toEqual([]);
  });
});
