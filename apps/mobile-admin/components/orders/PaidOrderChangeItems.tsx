import { type ReactNode, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import type { ThemeColors } from '@/constants/theme';
import { usePaidOrderAmendment } from '@/hooks/orders/usePaidOrderAmendment';
import type { OrderDetailsItem } from './order-details.types';
import { PaidOrderChangeItemsSheet } from './PaidOrderChangeItemsSheet';
import { PaidOrderVerifiedSettlement } from './PaidOrderVerifiedSettlement';

interface Props {
  orderId: string;
  merchantId: string;
  deferWorkspace?: boolean;
  colors: ThemeColors;
  items: OrderDetailsItem[];
  formatPrice: (amount: number) => string;
  renderItems?: (headerAction: ReactNode) => ReactNode;
}

export function PaidOrderChangeItems({
  orderId,
  merchantId,
  deferWorkspace,
  colors,
  items,
  formatPrice,
  renderItems,
}: Props) {
  const [open, setOpen] = useState(false);
  const [pressed, setPressed] = useState(false);
  const amendment = usePaidOrderAmendment(orderId, merchantId, deferWorkspace);
  const canOpen = Boolean(
    amendment.pending ||
      amendment.pendingUnreadable ||
      (amendment.canStart && items.length)
  );
  const summary = amendment.summary;
  const canRetryWorkspace = amendment.workspaceError && !deferWorkspace;
  const changeAction = canOpen ? (
    <Pressable
      accessibilityRole="button"
      onPress={() => setOpen(true)}
      onPressIn={() => setPressed(true)}
      onPressOut={() => setPressed(false)}
      style={{
        minHeight: 44,
        justifyContent: 'center',
        alignItems: 'center',
        borderColor: colors.primary,
        borderRadius: 12,
        borderWidth: 1,
        backgroundColor: colors.primary,
        paddingHorizontal: 12,
        flexShrink: 1,
        opacity: pressed ? 0.82 : 1,
      }}
    >
      <Text
        style={{
          color: colors.textOnPrimary,
          fontWeight: '600',
          textAlign: 'center',
        }}
      >
        {amendment.pending ? 'Check item change' : 'Change items'}
      </Text>
    </Pressable>
  ) : null;
  const showDetails =
    canRetryWorkspace ||
    amendment.workspaceLoading ||
    summary ||
    (amendment.verification?.summary && amendment.operatorId);

  return (
    <>
      {renderItems?.(changeAction)}
      {(showDetails || (!renderItems && changeAction)) && (
        <View style={{ marginBottom: 12, gap: 8 }}>
          {!renderItems && changeAction}
          {canRetryWorkspace && (
            <View style={{ gap: 4 }}>
              <Text style={{ color: colors.text, paddingHorizontal: 12 }}>
                Item changes could not load.
              </Text>
              <Pressable
                accessibilityRole="button"
                onPress={() => void amendment.refreshOrder()}
                style={{
                  minHeight: 44,
                  justifyContent: 'center',
                  paddingHorizontal: 12,
                }}
              >
                <Text style={{ color: colors.primary, fontWeight: '600' }}>
                  Retry item changes
                </Text>
              </Pressable>
            </View>
          )}
          {amendment.workspaceLoading && (
            <Text style={{ color: colors.text, paddingHorizontal: 12 }}>
              Loading item changes…
            </Text>
          )}
          {summary && (
            <Text style={{ color: colors.text, paddingHorizontal: 12 }}>
              {summary.state === 'awaiting_payment'
                ? `Item change · ${formatPrice(summary.balanceDueMinor / 100)} due`
                : summary.state === 'awaiting_refund'
                  ? `Item change · ${formatPrice(summary.refundOwedMinor / 100)} refund pending`
                  : summary.state === 'settled'
                    ? 'Item change settled'
                    : summary.state === 'reversed'
                      ? 'Item change reversed'
                      : summary.state === 'cancelled_for_recovery'
                        ? amendment.isVerifiedFunding
                          ? 'Order cancelled and refunds verified.'
                          : 'Item change cancelled — recovery required'
                        : 'Item change cancelled'}
            </Text>
          )}
          {amendment.verification?.summary && amendment.operatorId && (
            <PaidOrderVerifiedSettlement
              orderId={orderId}
              amendmentId={amendment.verification.summary.amendmentId}
              operatorId={amendment.operatorId}
              verification={amendment.verification}
              colors={colors}
              refreshOrder={amendment.refreshOrder}
              workspaceFresh={amendment.workspaceFresh}
            />
          )}
        </View>
      )}
      {open && (
        <PaidOrderChangeItemsSheet
          key={`${orderId}:${items.map((item) => item.id).join(':')}`}
          orderId={orderId}
          items={items}
          formatPrice={formatPrice}
          amendment={amendment}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}
