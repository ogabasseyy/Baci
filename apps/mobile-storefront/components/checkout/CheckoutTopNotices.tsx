import { router } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';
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
  scopedGroupStatus?: 'ready' | 'loading' | 'error' | 'empty';
  items: CartItem[];
  simulation: boolean;
  textColor: string;
}

/** The banners shown above the checkout steps: prize notice, group scope, then cart review. */
export function CheckoutTopNotices({
  cartReview,
  checkoutGroupBanner = null,
  scopedGroupStatus = 'ready',
  items,
  simulation,
  textColor,
}: CheckoutTopNoticesProps) {
  const colorScheme = (useColorScheme() ?? 'light') as 'light' | 'dark';
  const colors = Colors[colorScheme];

  return (
    <>
      <CheckoutPrizeNotice items={items} simulation={simulation} />
      {scopedGroupStatus !== 'ready' ? (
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
            {scopedGroupStatus === 'loading'
              ? 'Verifying which items belong in this checkout group…'
              : scopedGroupStatus === 'empty'
                ? 'There are no items in this checkout group. Return to cart to review your items.'
                : "Couldn't verify which items belong in this checkout group. Return to cart to try again."}
          </Text>
          {scopedGroupStatus === 'error' || scopedGroupStatus === 'empty' ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Return to cart"
              onPress={() => router.replace('/cart')}
              style={[styles.returnLink, { borderColor: colors.border }]}
            >
              <Text style={[styles.returnLinkText, { color: colors.primary }]}>
                Return to cart
              </Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}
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
  returnLink: {
    marginTop: 8,
    alignSelf: 'flex-start',
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  returnLinkText: {
    fontSize: 12,
    fontWeight: '600',
  },
});
