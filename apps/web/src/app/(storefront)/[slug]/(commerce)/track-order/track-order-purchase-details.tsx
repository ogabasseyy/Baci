import { Mail, MapPin, Phone } from 'lucide-react';
import { PaidOrderAmendmentNotice } from '@/components/paid-order-amendment-notice';
import { ThemedCard } from '@/components/themed';
import { CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Separator } from '@/components/ui/separator';
import { formatCurrency as formatCurrencyByCountry } from '@/lib/currency';
import { OrderItemRow } from './order-item-row';
import type { OrderData } from './track-order-types';

/** Deterministic currency→country mapping for formatting. */
const PREFERRED_COUNTRY_FOR_CURRENCY: Record<string, string> = {
  NGN: 'NG',
  USD: 'US',
  GBP: 'GB',
  EUR: 'DE',
  GHS: 'GH',
  KES: 'KE',
  ZAR: 'ZA',
  XOF: 'SN',
  XAF: 'CM',
  EGP: 'EG',
};

const getCountryCodeForCurrency = (currency?: string | null) =>
  (currency ? PREFERRED_COUNTRY_FOR_CURRENCY[currency] : null) ?? 'NG';

const formatCurrency = (amount: number, currency: string = 'NGN') =>
  formatCurrencyByCountry(amount, getCountryCodeForCurrency(currency));

export function TrackOrderPurchaseDetails({
  orderData,
}: {
  orderData: OrderData;
}) {
  return (
    <>
      {orderData.order.amendment && (
        <PaidOrderAmendmentNotice
          amendment={orderData.order.amendment}
          currency={orderData.order.currency}
        />
      )}
      {/* Order Items */}
      <ThemedCard>
        <CardHeader>
          <CardTitle>Order Items</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="space-y-4">
            {orderData.items.map((item) => (
              <OrderItemRow
                key={item.id}
                currency={orderData.order.currency}
                formatCurrency={formatCurrency}
                item={item}
              />
            ))}
          </div>

          <Separator className="my-4" />

          <div className="space-y-2 text-sm">
            <div className="flex justify-between">
              <span className="text-muted-foreground">Subtotal</span>
              <span>
                {formatCurrency(
                  orderData.order.subtotal,
                  orderData.order.currency
                )}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Shipping</span>
              <span>
                {formatCurrency(
                  orderData.order.shipping_cost,
                  orderData.order.currency
                )}
              </span>
            </div>
            {orderData.order.discount_amount > 0 && (
              <div className="flex justify-between text-green-600">
                <span>Discount</span>
                <span>
                  -
                  {formatCurrency(
                    orderData.order.discount_amount,
                    orderData.order.currency
                  )}
                </span>
              </div>
            )}
            <Separator />
            <div className="flex justify-between font-medium text-base">
              <span>Total</span>
              <span>
                {formatCurrency(
                  orderData.order.total,
                  orderData.order.currency
                )}
              </span>
            </div>
          </div>
        </CardContent>
      </ThemedCard>

      {/* Shipping & Contact */}
      <div className="grid gap-6 sm:grid-cols-2">
        <ThemedCard>
          <CardHeader>
            <CardTitle className="text-lg flex items-center gap-2">
              <MapPin className="size-4" />
              Shipping Address
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="font-medium">{orderData.customer.name}</p>
            <p className="text-sm text-muted-foreground mt-1">
              {orderData.shipping_address.address}
            </p>
            <p className="text-sm text-muted-foreground">
              {orderData.shipping_address.city},{' '}
              {orderData.shipping_address.state}
            </p>
            <p className="text-sm text-muted-foreground">
              {orderData.shipping_address.country}
            </p>
          </CardContent>
        </ThemedCard>

        <ThemedCard>
          <CardHeader>
            <CardTitle className="text-lg">Need Help?</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {orderData.merchant.support_email && (
              <a
                href={`mailto:${orderData.merchant.support_email}`}
                className="flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground transition-colors"
                style={{ color: 'var(--store-primary)' }}
              >
                <Mail className="size-4" />
                {orderData.merchant.support_email}
              </a>
            )}
            {orderData.merchant.support_phone && (
              <a
                href={`tel:${orderData.merchant.support_phone}`}
                className="flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground transition-colors"
                style={{ color: 'var(--store-primary)' }}
              >
                <Phone className="size-4" />
                {orderData.merchant.support_phone}
              </a>
            )}
            {!orderData.merchant.support_email &&
              !orderData.merchant.support_phone && (
                <p className="text-sm text-muted-foreground">
                  Contact {orderData.merchant.name} for support
                </p>
              )}
          </CardContent>
        </ThemedCard>
      </div>
    </>
  );
}
