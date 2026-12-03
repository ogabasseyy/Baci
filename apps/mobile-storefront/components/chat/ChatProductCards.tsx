import type { StorefrontAgentUiEvent } from '@baci/shared/contracts/storefront-agent-ui';
import { requiresProductSelection } from '@baci/shared/lib';
import Ionicons from '@react-native-vector-icons/ionicons';
import { Image } from 'expo-image';
import { router } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useUIStore } from '@/stores/ui-store';
import { formatPrice } from '@/types/product';

interface Props {
  events: StorefrontAgentUiEvent[];
  colors: { border: string; muted: string; text: string };
}

export function ChatProductCards({ events, colors }: Props) {
  const products = [
    ...new Map(
      events.flatMap((event) =>
        event.products.map((product) => [product.id, product] as const)
      )
    ).values(),
  ];
  return products.map((product) => {
    const slug = product.slug;
    if (!slug || !/^[a-z0-9][a-z0-9_-]{0,254}$/i.test(slug)) return null;
    const needsSelection = requiresProductSelection({
      has_variants: product.hasVariants,
      has_condition_offers: product.hasConditionOffers,
      available_conditions: product.availableConditions,
      variant_model: product.variantModel,
    });
    const detail =
      needsSelection || (product.manageStock && product.stock === null)
        ? 'View options'
        : product.manageStock && product.stock === 0
          ? 'Out of stock'
          : formatPrice(product.price);
    return (
      <Pressable
        key={product.id}
        accessibilityRole="button"
        accessibilityLabel={`View ${product.name}, ${detail}`}
        onPress={() => {
          useUIStore.getState().closeChat();
          router.push({ pathname: '/product/[slug]', params: { slug } });
        }}
        style={[cardStyles.card, { borderColor: colors.border }]}
      >
        {product.imageUrl?.startsWith('https://') ? (
          <Image
            source={product.imageUrl}
            contentFit="contain"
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
  image: { borderRadius: 6, height: 52, width: 52 },
  name: { fontSize: 14, fontWeight: '600' },
  placeholder: { alignItems: 'center', justifyContent: 'center' },
});
