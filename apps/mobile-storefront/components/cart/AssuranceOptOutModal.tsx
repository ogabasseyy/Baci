import Ionicons from '@react-native-vector-icons/ionicons';
import Constants from 'expo-constants';
import { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  ScrollView,
  Text,
  View,
} from 'react-native';
import type Colors from '@/constants/Colors';
import { withAlpha } from '@/constants/Colors';
import { resolveApiBaseUrl } from '@/lib/api-url';
import styles from './styles';

const PROTECTIVE_ACCESSORY_PATTERN =
  /screen\s*(?:guard|protector)|tempered\s*glass|\b(?:case|pouch|cover|sleeve)\b/i;

const API_URL = resolveApiBaseUrl(
  process.env.EXPO_PUBLIC_API_URL || Constants.expoConfig?.extra?.apiUrl
);

const MERCHANT_ID =
  Constants.expoConfig?.extra?.merchantId ||
  '6b5cb8a4-5575-456c-b936-8cdfae30db74';

export interface StorefrontAccessoryProduct {
  id: string;
  slug?: string;
  name: string;
  brand?: string;
  category?: string;
  category_slug?: string;
  description?: string;
  price: number;
  manage_stock?: boolean;
  stock?: number;
  image?: string;
  imageLarge?: string;
}

export function selectProtectiveAccessories(
  products: readonly StorefrontAccessoryProduct[]
): StorefrontAccessoryProduct[] {
  const inStock = products.filter(
    (product) =>
      Number(product.price) > 0 &&
      (!product.manage_stock || Number(product.stock ?? 1) > 0)
  );
  const protective = inStock.filter((product) =>
    PROTECTIVE_ACCESSORY_PATTERN.test(
      `${product.name} ${product.category ?? ''} ${product.description ?? ''}`
    )
  );
  const others = inStock.filter((product) => !protective.includes(product));
  return [...protective, ...others].slice(0, 3);
}

export function toAccessoryCartItem(product: StorefrontAccessoryProduct) {
  return {
    product_id: product.id,
    slug: product.slug || product.id,
    name: product.name,
    brand: product.brand,
    category: product.category,
    category_slug: product.category_slug,
    price: Number(product.price),
    quantity: 1,
    image_url: product.image || product.imageLarge,
  };
}

interface AssuranceOptOutModalProps {
  visible: boolean;
  itemName: string;
  existingCartProductIds: string[];
  formatPrice: (amount: number) => string;
  onKeepAssurance: () => void;
  onConfirmOptOut: () => void;
  onAddAccessory: (product: StorefrontAccessoryProduct) => void;
  colors: (typeof Colors)['light'];
}

export default function AssuranceOptOutModal({
  visible,
  itemName,
  existingCartProductIds,
  formatPrice,
  onKeepAssurance,
  onConfirmOptOut,
  onAddAccessory,
  colors,
}: AssuranceOptOutModalProps) {
  const [accessories, setAccessories] = useState<StorefrontAccessoryProduct[]>(
    []
  );
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!visible) return;

    const controller = new AbortController();
    let active = true;

    async function loadAccessories() {
      setLoading(true);
      try {
        const res = await fetch(
          `${API_URL}/api/storefront/products?merchant_id=${encodeURIComponent(MERCHANT_ID)}&category=accessories&limit=12`,
          { signal: controller.signal }
        );
        const payload = res.ok
          ? ((await res.json()) as { products?: StorefrontAccessoryProduct[] })
          : { products: [] };
        if (!active) return;
        const list = Array.isArray(payload.products) ? payload.products : [];
        setAccessories(selectProtectiveAccessories(list));
      } catch {
        if (!active) return;
        setAccessories([]);
      } finally {
        if (active) setLoading(false);
      }
    }

    void loadAccessories();

    return () => {
      active = false;
      controller.abort();
    };
  }, [visible]);

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      accessibilityViewIsModal
      onRequestClose={onKeepAssurance}
    >
      <View style={styles.warningOverlay}>
        <Pressable
          style={styles.warningBackdrop}
          onPress={onKeepAssurance}
          accessibilityRole="button"
          accessibilityLabel="Close protection warning"
        />
        <View style={[styles.warningModal, { backgroundColor: colors.card }]}>
          <View style={styles.warningHeader}>
            <View
              style={[
                styles.warningIconCircle,
                { backgroundColor: withAlpha(colors.warning, 0.16) },
              ]}
            >
              <Ionicons
                name="warning-outline"
                size={22}
                color={colors.warning}
              />
            </View>
            <Text style={[styles.warningTitle, { color: colors.text }]}>
              Lose Screen & Liquid Damage Coverage?
            </Text>
          </View>

          <Text
            style={[
              styles.warningDescription,
              { color: colors.textSecondary, marginBottom: 14 },
            ]}
          >
            Removing Ogabassey Assurance leaves{' '}
            <Text
              style={[styles.warningDescriptionBold, { color: colors.text }]}
            >
              {itemName}
            </Text>{' '}
            unprotected against accidental drops, cracked screens, and spills.
          </Text>

          {(loading || accessories.length > 0) && (
            <View style={styles.upsellSection}>
              <Text
                style={[styles.upsellHeading, { color: colors.textSecondary }]}
              >
                Protect it physically instead — add a case or guard
              </Text>
              {loading ? (
                <ActivityIndicator size="small" color={colors.primary} />
              ) : (
                <ScrollView
                  style={[styles.priceChangeList, styles.upsellList]}
                  contentContainerStyle={styles.priceChangeListContent}
                >
                  {accessories.map((accessory) => {
                    const isAdded = existingCartProductIds.includes(
                      accessory.id
                    );
                    return (
                      <View
                        key={accessory.id}
                        style={[
                          styles.priceChangeRow,
                          { borderColor: colors.border },
                        ]}
                      >
                        <View style={styles.accessoryMeta}>
                          <Text
                            style={[
                              styles.accessoryName,
                              { color: colors.text },
                            ]}
                            numberOfLines={1}
                          >
                            {accessory.name}
                          </Text>
                          <Text
                            style={[
                              styles.accessoryPrice,
                              { color: colors.textSecondary },
                            ]}
                          >
                            {formatPrice(Number(accessory.price))}
                          </Text>
                        </View>
                        <Pressable
                          disabled={isAdded}
                          onPress={() => onAddAccessory(accessory)}
                          accessibilityRole="button"
                          accessibilityLabel={
                            isAdded
                              ? `${accessory.name} added`
                              : `Add ${accessory.name}`
                          }
                          style={[
                            styles.upsellAddButton,
                            { borderColor: colors.border },
                            isAdded && styles.warningButtonDisabled,
                          ]}
                        >
                          <Text
                            style={[
                              styles.upsellAddButtonText,
                              { color: colors.primary },
                            ]}
                          >
                            {isAdded ? 'Added' : '+ Add'}
                          </Text>
                        </Pressable>
                      </View>
                    );
                  })}
                </ScrollView>
              )}
            </View>
          )}

          <View style={styles.warningButtons}>
            <Pressable
              onPress={onKeepAssurance}
              accessibilityRole="button"
              accessibilityLabel="Keep Ogabassey Assurance"
              style={({ pressed }) => [
                styles.warningPrimaryButton,
                { backgroundColor: colors.primary },
                pressed && styles.warningButtonPressed,
              ]}
            >
              <Text style={styles.warningPrimaryButtonText}>
                Keep Ogabassey Assurance
              </Text>
            </Pressable>
            <Pressable
              onPress={onConfirmOptOut}
              accessibilityRole="button"
              accessibilityLabel="Remove Protection Anyway"
              style={styles.warningCancelButton}
            >
              <Text
                style={[
                  styles.warningCancelButtonText,
                  { color: colors.textSecondary },
                ]}
              >
                Remove Protection Anyway
              </Text>
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
}
