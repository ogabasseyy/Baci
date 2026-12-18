import type {
  OpenOxygenCheckoutOrder,
  OpenOxygenConflictChoice,
} from '@baci/shared/oxygen';
import Ionicons from '@react-native-vector-icons/ionicons';
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import type Colors from '@/constants/Colors';
import { BRAND, palette, RADIUS, SPACING } from '@/constants/Colors';

type ColorsScheme = (typeof Colors)['light'];

interface OpenOxygenConflictModalProps {
  colors: ColorsScheme;
  openOrder: OpenOxygenCheckoutOrder | null;
  onResolve: (choice: OpenOxygenConflictChoice) => void;
}

function formatOpenOrderAmount(openOrder: OpenOxygenCheckoutOrder): string {
  const currency = openOrder.currency?.trim() || 'NGN';
  return `${currency} ${openOrder.total.toLocaleString()}`;
}

export function OpenOxygenConflictModal({
  colors,
  openOrder,
  onResolve,
}: OpenOxygenConflictModalProps) {
  if (!openOrder) return null;

  const canCancel = openOrder.canCancel !== false;
  const dismiss = () => onResolve('keep');

  return (
    <Modal
      visible
      transparent
      animationType="fade"
      accessibilityViewIsModal
      onRequestClose={dismiss}
      statusBarTranslucent
    >
      <View style={styles.overlay}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Dismiss open Oxygen order dialog"
          onPress={dismiss}
          style={StyleSheet.absoluteFill}
        />
        <View
          style={[
            styles.card,
            {
              backgroundColor: colors.card,
              borderColor: colors.border,
            },
          ]}
        >
          <ScrollView
            bounces={false}
            showsVerticalScrollIndicator={false}
            contentContainerStyle={styles.scrollContent}
          >
            <View style={styles.headerRow}>
              <View style={styles.iconBadge}>
                <Ionicons name="alert-circle" size={22} color={BRAND.primary} />
              </View>
              <Text style={[styles.title, { color: colors.text }]}>
                Open Oxygen Order Found
              </Text>
            </View>

            <Text style={[styles.description, { color: colors.textSecondary }]}>
              {openOrder.previousOrderNumber
                ? `Order #${openOrder.previousOrderNumber} is closed. Another unpaid Oxygen order remains`
                : 'You already have an unpaid Oxygen order'}{' '}
              (#{openOrder.orderNumber}) for {formatOpenOrderAmount(openOrder)}.
              {openOrder.stage === 'eligibility_required'
                ? ' The eligibility check is incomplete.'
                : ''}{' '}
              {canCancel
                ? 'Resume this order or cancel it before starting a new one.'
                : 'Resume this order or review your orders before starting a new one.'}
            </Text>

            <View style={styles.actions}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Resume Existing Order"
                onPress={() => onResolve('resume')}
                style={[
                  styles.primaryButton,
                  { backgroundColor: BRAND.primary },
                ]}
              >
                <Text style={styles.primaryButtonText}>
                  Resume Existing Order
                </Text>
              </Pressable>

              {canCancel ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Cancel Older Order"
                  onPress={() => onResolve('cancel_and_continue')}
                  style={[
                    styles.dangerButton,
                    { borderColor: palette.red[300] },
                  ]}
                >
                  <Text
                    style={[
                      styles.dangerButtonText,
                      { color: BRAND.primaryDark },
                    ]}
                  >
                    Cancel Older Order
                  </Text>
                </Pressable>
              ) : null}

              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Keep Existing Order"
                onPress={dismiss}
                style={[styles.secondaryButton, { borderColor: colors.border }]}
              >
                <Text
                  style={[styles.secondaryButtonText, { color: colors.text }]}
                >
                  Keep Existing Order
                </Text>
              </Pressable>
            </View>
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.5)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: SPACING.md,
  },
  card: {
    width: '100%',
    maxWidth: 400,
    maxHeight: '85%',
    borderRadius: RADIUS.xl,
    borderWidth: 1,
    padding: SPACING.lg,
  },
  scrollContent: {
    gap: SPACING.md,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
  },
  iconBadge: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: palette.red[50],
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: {
    flex: 1,
    fontSize: 17,
    fontWeight: '700',
  },
  description: {
    fontSize: 14,
    lineHeight: 20,
  },
  actions: {
    gap: SPACING.sm,
  },
  primaryButton: {
    paddingVertical: 13,
    paddingHorizontal: SPACING.md,
    borderRadius: RADIUS.lg,
    alignItems: 'center',
  },
  primaryButtonText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '700',
  },
  dangerButton: {
    paddingVertical: 12,
    paddingHorizontal: SPACING.md,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    alignItems: 'center',
  },
  dangerButtonText: {
    fontSize: 15,
    fontWeight: '600',
  },
  secondaryButton: {
    paddingVertical: 12,
    paddingHorizontal: SPACING.md,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    alignItems: 'center',
  },
  secondaryButtonText: {
    fontSize: 15,
    fontWeight: '600',
  },
});
