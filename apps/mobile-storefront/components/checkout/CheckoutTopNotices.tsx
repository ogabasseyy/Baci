import { StyleSheet, Text, View } from 'react-native';
import { useColorScheme } from '@/components/useColorScheme';
import Colors from '@/constants/Colors';
import type { useCartCheckoutSnapshot } from '@/hooks/use-cart-checkout-snapshot';
import type { CartItem } from '@/stores/cart-store';
import { CartCheckoutReviewNotice } from './CartCheckoutReviewNotice';
import { CheckoutPrizeNotice } from './CheckoutPrizeNotice';
import type { MobileCheckoutGroupBanner } from './use-checkout-pod-scope';

interface CheckoutTopNoticesProps {
  cartReview: Pick<
    ReturnType<typeof useCartCheckoutSnapshot>,
    'retry' | 'review' | 'status'
  >;
  checkoutGroupBanner?: MobileCheckoutGroupBanner | null;
  items: CartItem[];
  simulation: boolean;
  textColor: string;
}

/** The banners shown above the checkout steps: prize notice, group scope, then cart review. */
export function CheckoutTopNotices({
  cartReview,
  checkoutGroupBanner = null,
  items,
  simulation,
  textColor,
}: CheckoutTopNoticesProps) {
  const colorScheme = (useColorScheme() ?? 'light') as 'light' | 'dark';
  const colors = Colors[colorScheme];

  return (
    <>
      <CheckoutPrizeNotice items={items} simulation={simulation} />
      {checkoutGroupBanner ? (
        <View
          style={[
            styles.groupBanner,
            {
              borderColor: colors.border,
              backgroundColor: colors.card,
            },
          ]}
        >
          <Text style={[styles.groupBannerText, { color: colors.text }]}>
            Checking out {checkoutGroupBanner.activeCount}{' '}
            {checkoutGroupBanner.group === 'pod'
              ? 'Pay on Delivery'
              : 'online-only'}{' '}
            {checkoutGroupBanner.activeCount === 1 ? 'item' : 'items'} —{' '}
            {checkoutGroupBanner.remainingCount}{' '}
            {checkoutGroupBanner.remainingCount === 1 ? 'item' : 'items'} will
            stay in your cart.
          </Text>
        </View>
      ) : null}
      <CartCheckoutReviewNotice
        status={cartReview.status}
        review={cartReview.review}
        onRetry={cartReview.retry}
        textColor={textColor}
      />
    </>
  );
}

const styles = StyleSheet.create({
  groupBanner: {
    marginHorizontal: 16,
    marginBottom: 8,
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  groupBannerText: {
    fontSize: 12,
    lineHeight: 17,
  },
});
