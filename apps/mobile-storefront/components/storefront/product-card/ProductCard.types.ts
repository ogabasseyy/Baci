import type { ReactNode } from 'react';
import type { Product } from '@/types/product';

export interface ProductCardProps {
  product: Product;
  neutralPrice?: boolean;
  modernSearch?: boolean;
  footer?: ReactNode;
  variant?: 'grid' | 'editorial' | 'list';
  screenWidth?: number;
  onPress?: () => void;
  onPressIn?: () => void;
  onWishlistToggle?: (product: Product) => void;
  blurhash?: string;
}

export interface ProductCardContentProps extends ProductCardProps {
  screenWidth: number;
}
