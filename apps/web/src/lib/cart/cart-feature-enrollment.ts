import {
  type MerchantFeatureSource,
  merchantHasFeature,
} from '@/lib/merchant-has-feature';

export type CartEnrollmentRequirement =
  | 'anonymous'
  | 'shared_cart'
  | 'shared_cart_accounts'
  | 'shared_cart_realtime';

export function hasRequiredCartEnrollment(
  features: MerchantFeatureSource | null | undefined,
  requirement: CartEnrollmentRequirement = 'anonymous'
): boolean {
  if (!features) return false;
  switch (requirement) {
    case 'anonymous':
      return (
        merchantHasFeature(features, 'shared_cart') ||
        merchantHasFeature(features, 'edge_anonymous_cart')
      );
    case 'shared_cart':
      return merchantHasFeature(features, 'shared_cart');
    case 'shared_cart_accounts':
      return (
        merchantHasFeature(features, 'shared_cart') &&
        merchantHasFeature(features, 'shared_cart_accounts')
      );
    case 'shared_cart_realtime':
      return (
        merchantHasFeature(features, 'shared_cart') &&
        merchantHasFeature(features, 'shared_cart_realtime')
      );
  }
}
