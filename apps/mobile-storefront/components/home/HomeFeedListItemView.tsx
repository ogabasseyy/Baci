import { View } from 'react-native';
import { AdSlot } from '@/components/ads/AdSlot';
import { ProductCard } from '@/components/storefront/ProductCard';
import type { CardVariant } from '@/lib/templates';
import type { HomeFeedListItem } from './HomeFeedList';
import { homeFeedStyles } from './home-feed.styles';

/**
 * One row of the home feed list: a product card in the current variant, an
 * inline full-span ad row, or the end sentinel that triggers pagination before
 * footer blocks extend the measured list end.
 */
export function HomeFeedListItemView({
  item,
  index,
  target,
  currentVariant,
  neutralPrice,
  screenWidth,
  onProductDataEndReached,
}: {
  item: HomeFeedListItem;
  index: number;
  target?: string;
  currentVariant: CardVariant;
  neutralPrice?: boolean;
  screenWidth?: number;
  onProductDataEndReached: () => void;
}) {
  if (item.kind === 'product-list-end') {
    return (
      <View
        testID="home-feed-product-end-sentinel"
        style={homeFeedStyles.productEndSentinel}
        onLayout={target === 'Cell' ? onProductDataEndReached : undefined}
      />
    );
  }

  if (item.kind === 'in-feed-ad') {
    if (target !== 'Cell') {
      return (
        <View
          style={[
            homeFeedStyles.inFeedAdCell,
            homeFeedStyles.inFeedAdMeasurementPlaceholder,
          ]}
          testID="home-feed-ad-measurement-placeholder"
        />
      );
    }
    return (
      <View style={homeFeedStyles.inFeedAdCell}>
        <AdSlot placement="PRODUCT_GRID_IN_FEED" />
      </View>
    );
  }

  if (currentVariant === 'grid') {
    const isLeftColumn = (item.columnIndex ?? index) % 2 === 0;
    return (
      <View
        style={[
          homeFeedStyles.productWrapper,
          isLeftColumn
            ? homeFeedStyles.productLeft
            : homeFeedStyles.productRight,
        ]}
      >
        <ProductCard
          neutralPrice={neutralPrice}
          product={item.product}
          screenWidth={screenWidth}
          variant="grid"
        />
      </View>
    );
  }

  return (
    <View style={homeFeedStyles.fullWidthCell}>
      <ProductCard
        neutralPrice={neutralPrice}
        product={item.product}
        screenWidth={screenWidth}
        variant={currentVariant}
      />
    </View>
  );
}
