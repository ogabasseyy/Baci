import type { ProductCardProps } from './product-card/ProductCard.types';
import { ProductCardAutoWidth } from './product-card/ProductCardAutoWidth';
import { ProductCardContent } from './product-card/ProductCardContent';

export const BLURHASH_VARIANTS = {
  default: 'L6PZfSi_.AyE_3t7t7RjE1%MWBR*',
  electronics: 'L5H2EC=PM+yV0g-mq.wG9c010J}I',
  fashion: 'L8N]~R9G.TtQ~B9at7WC02M{9aIA',
  food: 'L9Ry;S~V.A-;~W9uM{IURiE2E3s:',
  beauty: 'LBP?syt7~pt7~WofM{fQ~ps:9ZWB',
} as const;

export function ProductCard(props: ProductCardProps) {
  if (typeof props.screenWidth === 'number') {
    return <ProductCardContent {...props} screenWidth={props.screenWidth} />;
  }
  return <ProductCardAutoWidth {...props} />;
}
