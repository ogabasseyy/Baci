import {
  requiresProductSelection,
  resolveDefaultVariantSelection,
} from '@baci/shared/lib';
import { router } from 'expo-router';
import {
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from 'react-native-reanimated';
import { useColorScheme } from '@/components/useColorScheme';
import Colors, { BRAND, SPRING_CONFIG } from '@/constants/Colors';
import { useHaptics } from '@/hooks/use-haptics';
import { resolveCartItemImageUrl } from '@/lib/cart-display';
import { createSafeBoundedImageSource } from '@/lib/safe-bounded-image-source';
import { selectCartQuantities, useCartStore } from '@/stores/cart-store';
import { selectSavedProductIds, useSavedStore } from '@/stores/saved-store';
import { trackCartAdd, trackWishlistAdd } from '../product-card-tracking';
import EditorialProductCard from './EditorialProductCard';
import GridProductCard from './GridProductCard';
import ListProductCard from './ListProductCard';
import type { ProductCardContentProps } from './ProductCard.types';
import SearchGridProductCard from './SearchGridProductCard';
import { useProductCardImage } from './use-product-card-image';

const DEFAULT_BLURHASH = 'L6PZfSi_.AyE_3t7t7RjE1%MWBR*';

export function ProductCardContent({
  product,
  neutralPrice = false,
  modernSearch = false,
  footer,
  variant = 'grid',
  screenWidth,
  onPress,
  onPressIn,
  onWishlistToggle,
  blurhash = DEFAULT_BLURHASH,
}: ProductCardContentProps) {
  const gridWidth = (screenWidth - 48) / 2;

  const scale = useSharedValue(1);
  const heartScale = useSharedValue(1);
  const addItem = useCartStore((state) => state.addItem);
  const toggleSaved = useSavedStore((state) => state.toggleSaved);

  const isSaved = useSavedStore((state) =>
    selectSavedProductIds(state).has(String(product.id))
  );

  const colorScheme = useColorScheme();
  const colors = Colors[colorScheme ?? 'light'];
  const haptics = useHaptics();
  const priceColor = neutralPrice ? colors.text : BRAND.primary;

  const cartItemCount = useCartStore(
    (state) => selectCartQuantities(state).get(String(product.id)) ?? 0
  );
  const defaultVariantSelection = resolveDefaultVariantSelection(product);
  const requiresSelection = requiresProductSelection(product);
  const displayProduct = product.searchMatch
    ? {
        ...product,
        price: product.searchMatch.price ?? product.price,
        compare_at_price: undefined,
      }
    : product.has_variants && defaultVariantSelection
      ? {
          ...product,
          price: defaultVariantSelection.price,
          compare_at_price: defaultVariantSelection.compareAtPrice,
        }
      : product;

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ scale: scale.get() }],
  }));

  const heartAnimatedStyle = useAnimatedStyle(() => ({
    transform: [{ scale: heartScale.get() }],
  }));

  const handlePress = () => {
    if (!product.slug) return;

    if (onPress) {
      onPress();
    } else {
      router.push(`/product/${product.slug}`);
    }
  };

  const handleAnimateIn = () => {
    scale.set(withSpring(0.96, SPRING_CONFIG.snappy));
    onPressIn?.();
  };

  const handleAnimateOut = () => {
    scale.set(withSpring(1, SPRING_CONFIG.snappy));
  };

  const handleWishlistPress = () => {
    heartScale.set(
      withSpring(1.3, SPRING_CONFIG.snappy, () => {
        heartScale.set(withSpring(1, SPRING_CONFIG.snappy));
      })
    );

    const shouldTrackWishlistAdd = !isSaved;
    toggleSaved(product);
    if (shouldTrackWishlistAdd) {
      trackWishlistAdd(product);
    }
    onWishlistToggle?.(product);
  };

  const { imageAttemptUri, imageProps, showLocalPlaceholder } =
    useProductCardImage(product, blurhash);

  const imageWidth =
    variant === 'list'
      ? 100
      : variant === 'editorial'
        ? screenWidth - 32
        : gridWidth;
  const imageSource = createSafeBoundedImageSource({
    fit: modernSearch ? 'inside' : 'cover',
    height: variant === 'editorial' ? imageWidth / 0.8 : imageWidth,
    uri: imageAttemptUri,
    width: imageWidth,
  });
  const quickAddImageUrl = resolveCartItemImageUrl({
    displayedImageUrl: imageAttemptUri,
    variantImageUrl: defaultVariantSelection?.variant.image,
    variantImages: defaultVariantSelection?.variant.images,
    fallbackImageUrl: product.image,
  });

  const handleAddToCart = () => {
    if (product.searchMatch) {
      handlePress();
      return;
    }
    if (requiresSelection) {
      router.push(`/product/${product.slug}`);
      return;
    }

    if (product.has_variants && !defaultVariantSelection) {
      router.push(`/product/${product.slug}`);
      return;
    }

    haptics.light();

    addItem({
      product_id: product.id,
      slug: product.slug,
      name: product.name,
      variant_id: defaultVariantSelection?.variant.id,
      variant_attributes:
        defaultVariantSelection &&
        Object.keys(defaultVariantSelection.attributes).length > 0
          ? defaultVariantSelection.attributes
          : undefined,
      price: defaultVariantSelection?.price ?? product.price,
      compare_at_price:
        defaultVariantSelection?.compareAtPrice ?? product.compare_at_price,
      quantity: 1,
      image_url: quickAddImageUrl,
      condition: product.condition,
      color: defaultVariantSelection?.color,
      storage: defaultVariantSelection?.storage,
      variant_name: defaultVariantSelection?.variant.name,
    });
    trackCartAdd(product, defaultVariantSelection?.price ?? product.price);
  };

  if (variant === 'editorial') {
    return (
      <EditorialProductCard
        product={displayProduct}
        priceColor={priceColor}
        imageSource={imageSource}
        imageProps={imageProps}
        showLocalPlaceholder={showLocalPlaceholder}
        handlePress={handlePress}
        handleAnimateIn={handleAnimateIn}
        handleAnimateOut={handleAnimateOut}
        handleWishlistPress={handleWishlistPress}
        handleAddToCart={handleAddToCart}
        isSaved={isSaved}
        cartItemCount={cartItemCount}
        animatedStyle={animatedStyle}
        heartAnimatedStyle={heartAnimatedStyle}
        textColor={colors.text}
        screenWidth={screenWidth}
      />
    );
  }

  if (variant === 'list') {
    return (
      <ListProductCard
        product={displayProduct}
        priceColor={priceColor}
        imageSource={imageSource}
        imageProps={imageProps}
        showLocalPlaceholder={showLocalPlaceholder}
        handlePress={handlePress}
        handleAnimateIn={handleAnimateIn}
        handleAnimateOut={handleAnimateOut}
        handleWishlistPress={handleWishlistPress}
        handleAddToCart={handleAddToCart}
        isSaved={isSaved}
        cartItemCount={cartItemCount}
        animatedStyle={animatedStyle}
        heartAnimatedStyle={heartAnimatedStyle}
        colors={colors}
      />
    );
  }

  const GridCard = modernSearch ? SearchGridProductCard : GridProductCard;
  return (
    <GridCard
      footer={footer}
      priceColor={priceColor}
      product={displayProduct}
      imageSource={imageSource}
      imageProps={imageProps}
      showLocalPlaceholder={showLocalPlaceholder}
      handlePress={handlePress}
      handleAnimateIn={handleAnimateIn}
      handleAnimateOut={handleAnimateOut}
      handleWishlistPress={handleWishlistPress}
      handleAddToCart={handleAddToCart}
      isSaved={isSaved}
      cartItemCount={cartItemCount}
      animatedStyle={animatedStyle}
      heartAnimatedStyle={heartAnimatedStyle}
      gridWidth={gridWidth}
      shadowColor={colors.black}
      colors={colors}
    />
  );
}
