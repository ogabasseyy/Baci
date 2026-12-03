import type { ReactNode } from 'react';
import { View } from 'react-native';
import type { ThemeColors } from '@/constants/theme';
import { OrderDetailsItemsCard } from './OrderDetailsItemsCard';
import { OrderDetailsPaymentCard } from './OrderDetailsPaymentCard';
import type {
  OrderAmendmentPayment,
  OrderAmendmentRefund,
  OrderDetailsItem,
} from './order-details.types';
import { PaidOrderChangeItems } from './PaidOrderChangeItems';

interface OrderDetailsItemsAndPaymentSectionProps {
  amountPaid: number;
  amendmentPayments?: OrderAmendmentPayment[];
  amendmentRefunds?: OrderAmendmentRefund[];
  balance: number;
  colors: ThemeColors;
  discountAmount: number;
  formatPrice: (amount: number) => string;
  giftWrappingFee?: number;
  items: OrderDetailsItem[];
  amendment?: { orderId: string; merchantId: string; deferWorkspace: boolean };
  onRecordPayment: () => void;
  onRequestPayment: () => void;
  onSelectItem: (item: OrderDetailsItem) => void;
  paymentColor: string;
  paymentLabel: string;
  paymentMethod?: string | null;
  paymentStatus: string;
  shippingFee?: number | null;
  showVat?: boolean;
  subtotal?: number | null;
  taxAmount?: number;
  total: number;
  vatLabel?: string;
  walletAmountUsed?: number;
}

export function OrderDetailsItemsAndPaymentSection({
  amountPaid,
  amendmentPayments,
  amendmentRefunds,
  balance,
  colors,
  discountAmount,
  formatPrice,
  giftWrappingFee,
  items,
  amendment,
  onRecordPayment,
  onRequestPayment,
  onSelectItem,
  paymentColor,
  paymentLabel,
  paymentMethod,
  paymentStatus,
  shippingFee,
  showVat,
  subtotal,
  taxAmount,
  total,
  vatLabel,
  walletAmountUsed,
}: OrderDetailsItemsAndPaymentSectionProps) {
  const renderItems = (headerAction?: ReactNode) => (
    <OrderDetailsItemsCard
      colors={colors}
      formatPrice={formatPrice}
      headerAction={headerAction}
      items={items}
      onSelectItem={onSelectItem}
    />
  );
  return (
    <View>
      {amendment ? (
        <PaidOrderChangeItems
          key={`${amendment.merchantId}:${amendment.orderId}`}
          {...amendment}
          colors={colors}
          items={items}
          formatPrice={formatPrice}
          renderItems={renderItems}
        />
      ) : (
        renderItems()
      )}
      <OrderDetailsPaymentCard
        amountPaid={amountPaid}
        amendmentPayments={amendmentPayments}
        amendmentRefunds={amendmentRefunds}
        balance={balance}
        colors={colors}
        discountAmount={discountAmount}
        formatPrice={formatPrice}
        giftWrappingFee={giftWrappingFee}
        onRecordPayment={onRecordPayment}
        onRequestPayment={onRequestPayment}
        paymentColor={paymentColor}
        paymentLabel={paymentLabel}
        paymentMethod={paymentMethod}
        paymentStatus={paymentStatus}
        shippingFee={shippingFee}
        showVat={showVat}
        subtotal={subtotal}
        taxAmount={taxAmount}
        total={total}
        vatLabel={vatLabel}
        walletAmountUsed={walletAmountUsed}
      />
    </View>
  );
}
