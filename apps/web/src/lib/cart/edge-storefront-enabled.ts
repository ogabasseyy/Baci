import {
  type MerchantFeatureSource,
  merchantHasFeature,
} from '@/lib/merchant-has-feature';

export function isMerchantEdgeStorefrontEnabled(
  features: MerchantFeatureSource | null | undefined
): boolean {
  return Boolean(
    features && merchantHasFeature(features, 'edge_anonymous_cart')
  );
}
