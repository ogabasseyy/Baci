'use client';

import { ArrowUpRight, ShieldCheck } from 'lucide-react';
import Link from 'next/link';
import { formatOrderItemOptionLabel } from '@baci/shared/lib';
import { formatOrderStatus } from '@/app/(storefront)/[slug]/(customer)/account/orders/[orderId]/format-order-status';
import { buildStorefrontProductPath } from '@/lib/build-storefront-product-path';
import { useCurrency } from '@/hooks/use-currency';
import { formatCurrencyWithConfig, getCurrencyConfig } from '@/lib/currency';
import { asRoute, joinRouteBasePath } from '@/lib/routes';
import { EmptyState } from '../components/empty-state';
import { OrderItemThumbnail } from './order-item-thumbnail';

interface OrderItem {
  id: string;
  name?: string | null;
  product_name?: string | null;
  quantity: number;
  price: number;
  product_slug?: string | null;
  category_slug?: string | null;
  image_url?: string | null;
  product_images?: string[];
  condition?: string | null;
  variant_name?: string | null;
  has_assurance?: boolean;
}

export interface PurchaseHistoryOrder {
  id: string;
  order_number: string;
  created_at: string;
  currency?: string | null;
  total: number;
  payment_method?: string | null;
  payment_status?: string | null;
  shipping_status?: string | null;
  items: OrderItem[];
}

export function OgabasseyV2PurchaseHistory({
  orders,
  basePath = '',
}: {
  orders: PurchaseHistoryOrder[];
  basePath?: string;
}) {
  const { formatCurrency } = useCurrency();
  const getHref = (path: string) => asRoute(joinRouteBasePath(basePath, path));

  const formatOrderCurrency = (
    amount: number,
    storedCurrency?: string | null
  ) => {
    const code = storedCurrency?.trim().toUpperCase();
    if (code) {
      const config = getCurrencyConfig(null, code);
      if (config.code === code) return formatCurrencyWithConfig(amount, config);
    }
    return formatCurrency(amount);
  };

  if (orders.length === 0) {
    return (
      <div className="oga-account-orders-empty">
        <EmptyState
          variant="history"
          title="No purchase history"
          description="You haven't bought anything yet. Your purchased items will appear here."
          actionLabel="Start Shopping"
          actionLink={getHref('/products')}
        />
      </div>
    );
  }

  return (
    <div className="oga-account-order-list">
      {orders.map((order) => {
        const orderPath = `/account/orders/${encodeURIComponent(order.id)}`;
        return (
          <article key={order.id} className="oga-account-order-card">
            <header className="oga-account-order-card-heading">
              <div>
                <h2>Order #{order.order_number}</h2>
                <p>
                  Purchased on{' '}
                  {new Date(order.created_at).toLocaleDateString('en-US', {
                    year: 'numeric',
                    month: 'short',
                    day: 'numeric',
                  })}
                </p>
              </div>
              <ul
                className="oga-account-order-badges"
                aria-label="Order status"
              >
                {order.shipping_status && (
                  <li data-positive={order.shipping_status === 'delivered'}>
                    {formatOrderStatus(order.shipping_status)}
                  </li>
                )}
                {order.payment_status && (
                  <li data-positive={order.payment_status === 'paid'}>
                    {formatOrderStatus(
                      order.payment_status,
                      order.payment_method
                    )}
                  </li>
                )}
              </ul>
              <p className="oga-account-order-total">
                <span>Total</span>
                <strong>
                  {formatOrderCurrency(order.total, order.currency)}
                </strong>
              </p>
            </header>
            <ul
              className="oga-account-order-items"
              aria-label="Purchased items"
            >
              {order.items.map((item, index) => {
                const itemName = item.name || item.product_name;
                const productSlug = item.product_slug?.trim();
                const buyAgainPath = productSlug
                  ? buildStorefrontProductPath(productSlug, null, item.category_slug)
                  : itemName
                    ? `/search?q=${encodeURIComponent(itemName)}`
                    : null;
                const option = formatOrderItemOptionLabel({
                  condition: item.condition,
                  variantName: item.variant_name,
                });
                return (
                  <li
                    key={item.id || index}
                    className="oga-account-history-item"
                  >
                    <OrderItemThumbnail
                      src={item.image_url || item.product_images?.[0]}
                    />
                    <div className="oga-account-order-item-info">
                      <h3>{itemName || 'Product'}</h3>
                      {option && <p>{option}</p>}
                      <p>
                        Qty: {item.quantity} ·{' '}
                        {formatOrderCurrency(item.price, order.currency)}
                      </p>
                    </div>
                    {buyAgainPath && (
                      <Link
                        href={getHref(buyAgainPath)}
                        prefetch={false}
                        className="oga-account-order-link"
                        aria-label={
                          itemName ? `Buy ${itemName} again` : undefined
                        }
                      >
                        Buy Again
                      </Link>
                    )}
                  </li>
                );
              })}
            </ul>
            <div className="oga-account-order-card-actions">
              <Link
                href={getHref(orderPath)}
                prefetch={false}
                className="oga-account-order-link oga-account-order-primary"
              >
                View Order Details <ArrowUpRight size={16} aria-hidden="true" />
              </Link>
              {order.items.some((item) => item.has_assurance) && (
                <Link
                  href={getHref(`${orderPath}/insurance`)}
                  className="oga-account-order-link"
                  prefetch={false}
                >
                  <ShieldCheck size={16} aria-hidden="true" /> Manage Ogabassey
                  Assurance
                </Link>
              )}
            </div>
          </article>
        );
      })}
    </div>
  );
}
