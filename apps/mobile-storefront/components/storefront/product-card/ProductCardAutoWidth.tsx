import { useWindowDimensions } from 'react-native';
import type { ProductCardProps } from './ProductCard.types';
import { ProductCardContent } from './ProductCardContent';

export function ProductCardAutoWidth(props: ProductCardProps) {
  const { width } = useWindowDimensions();
  return <ProductCardContent {...props} screenWidth={width} />;
}
