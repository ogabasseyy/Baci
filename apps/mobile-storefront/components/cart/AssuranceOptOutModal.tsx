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
import {
  type StorefrontAccessoryProduct,
  selectProtectiveAccessories,
} from './assurance-opt-out-helpers';
import styles from './styles';

const API_URL = resolveApiBaseUrl(
  process.env.EXPO_PUBLIC_API_URL || Constants.expoConfig?.extra?.apiUrl
);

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
  const merchantId =
    typeof Constants.expoConfig?.extra?.merchantId === 'string'
      ? Constants.expoConfig.extra.merchantId.trim()
      : '';

  useEffect(() => {
    if (!visible) return;
    if (!merchantId) {
      setAccessories([]);
      return;
    }

    const controller = new AbortController();
    let active = true;

    async function loadAccessories() {
      setLoading(true);
      try {
        const res = await fetch(
          `${API_URL}/api/storefront/products?merchant_id=${encodeURIComponent(merchantId)}&category=accessories&limit=12`,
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
  }, [visible, merchantId]);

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
