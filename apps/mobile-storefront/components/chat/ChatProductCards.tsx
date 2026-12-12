import type { StorefrontAgentUiEvent } from '@baci/shared/contracts/storefront-agent-ui';
import { requiresProductSelection } from '@baci/shared/lib';
import Ionicons from '@react-native-vector-icons/ionicons';
import { Image } from 'expo-image';
import { router } from 'expo-router';
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native';
import { useMerchant } from '@/hooks/use-merchant';
import { createSafeBoundedImageSource } from '@/lib/safe-bounded-image-source';
import { chatProductRouteIdSchema } from '@/schemas/chat-product-route-id';
import { useUIStore } from '@/stores/ui-store';
import { getChatDisplayProducts } from './get-chat-display-products';

const CARD_IMAGE_SIZE = 52;

interface Props {
  events: StorefrontAgentUiEvent[];
  colors: { border: string; muted: string; text: string };
}

function createPriceFormatter(rawCurrency?: string | null) {
  const currency = rawCurrency?.trim().toUpperCase();
  if (!currency || !/^[A-Z]{3}$/.test(currency)) return null;
  try {
    return new Intl.NumberFormat(currency === 'NGN' ? 'en-NG' : undefined, {
      style: 'currency',
      currency,
      minimumFractionDigits: 0,
    });
  } catch {
    return null;
  }
}

export function ChatProductCards({ events, colors }: Props) {
  const { data: merchant } = useMerchant();
  const priceFormatter = createPriceFormatter(merchant?.payout_currency);
  return getChatDisplayProducts(events).map((product) => {
    const { imageUrl: thumbnailUrl, slug } = product;
    const routeId = chatProductRouteIdSchema.safeParse(product.id);
    const needsSelection = requiresProductSelection({
      has_variants: product.hasVariants,
      has_condition_offers: product.hasConditionOffers,
      available_conditions: product.availableConditions,
      variant_model: product.variantModel,
    });
    const detail = needsSelection
      ? 'View options'
      : product.manageStock && product.stock === null
        ? 'Check availability'
        : product.manageStock && product.stock === 0
          ? 'Out of stock'
          : (priceFormatter?.format(product.price) ?? 'View price');
    return (
      <Pressable
        key={product.id}
        accessibilityRole="button"
        accessibilityLabel={`View ${product.name}, ${detail}`}
        onPress={() => {
          try {
            router.push({
              pathname: '/product/[slug]',
              params: {
                ...product.selection,
                slug: routeId.success ? routeId.data : slug,
              },
            });
          } catch {
            Alert.alert('Couldn’t open product', 'Please try again.');
            return;
          }
          useUIStore.getState().closeChat();
        }}
        style={[cardStyles.card, { borderColor: colors.border }]}
      >
        {thumbnailUrl ? (
          <Image
            testID="chat-product-image"
            source={createSafeBoundedImageSource({
              uri: thumbnailUrl,
              width: CARD_IMAGE_SIZE,
              height: CARD_IMAGE_SIZE,
            })}
            contentFit="contain"
            enforceEarlyResizing
            autoplay={false}
            accessible={false}
            style={[cardStyles.image, { backgroundColor: colors.muted }]}
          />
        ) : (
          <View
            testID="chat-product-image-placeholder"
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
            style={[
              cardStyles.image,
              cardStyles.placeholder,
              { backgroundColor: colors.muted },
            ]}
          >
            <Ionicons name="image-outline" size={20} color={colors.text} />
          </View>
        )}
        <View style={cardStyles.description}>
          <Text style={[cardStyles.name, { color: colors.text }]}>
            {product.name}
          </Text>
          <Text style={{ color: colors.text }}>{detail}</Text>
        </View>
      </Pressable>
    );
  });
}

const cardStyles = StyleSheet.create({
  card: {
    alignItems: 'center',
    borderRadius: 12,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 10,
    marginTop: 8,
    minHeight: 52,
    padding: 8,
  },
  description: { flex: 1, gap: 4 },
  image: { borderRadius: 6, height: CARD_IMAGE_SIZE, width: CARD_IMAGE_SIZE },
  name: { fontSize: 14, fontWeight: '600' },
  placeholder: { alignItems: 'center', justifyContent: 'center' },
});
