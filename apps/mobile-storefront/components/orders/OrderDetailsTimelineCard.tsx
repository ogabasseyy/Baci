import Ionicons from '@react-native-vector-icons/ionicons';
import { Text, TouchableOpacity, View } from 'react-native';
import { BRAND } from '@/constants/Colors';
import {
  CUSTOMER_ORDER_PROGRESS_STEPS,
  type CustomerOrderStatusMeta,
  getCustomerOrderProgressState,
} from '@/lib/customer-order-status';
import { orderDetailsTimelineCardStyles as styles } from './OrderDetailsTimelineCard.styles';
import { getOrderDeliveryGuidance } from './order-delivery-guidance';

interface OrderDetailsTimelineCardColors {
  border: string;
  card: string;
  muted: string;
  text: string;
  textSecondary: string;
}

interface OrderDetailsTimelineCardStatusPalette {
  accent: string;
  border: string;
  surface: string;
}

interface OrderDetailsTimelineCardProps {
  shippingStatus: string;
  paymentStatus?: string | null;
  paymentMethod?: string | null;
  deliveryMethod?: string | null;
  shippingProvider?: string | null;
  shippingCity?: string | null;
  shippingState?: string | null;
  statusMeta: CustomerOrderStatusMeta;
  statusPalette: OrderDetailsTimelineCardStatusPalette;
  colors: OrderDetailsTimelineCardColors;
  trackingNumber?: string;
  onTrackOrder: () => void;
}

export function OrderDetailsTimelineCard({
  shippingStatus,
  paymentStatus,
  paymentMethod,
  deliveryMethod,
  shippingProvider,
  shippingCity,
  shippingState,
  statusMeta,
  statusPalette,
  colors,
  trackingNumber,
  onTrackOrder,
}: OrderDetailsTimelineCardProps) {
  const deliveryGuidance = getOrderDeliveryGuidance({
    statusKey: statusMeta.key,
    deliveryMethod,
    shippingProvider,
    shippingCity,
    shippingState,
    trackingNumber,
  });
  return (
    <View style={[styles.card, { backgroundColor: colors.card }]}>
      <Text style={[styles.sectionTitle, { color: colors.text }]}>
        Order Status
      </Text>
      <View
        style={[styles.timelineTrack, { backgroundColor: colors.border }]}
      />
      <View style={styles.timeline}>
        {CUSTOMER_ORDER_PROGRESS_STEPS.map((step) => {
          const progressState = getCustomerOrderProgressState(
            shippingStatus,
            step.key,
            { paymentStatus, paymentMethod }
          );
          const isCompleted = progressState === 'completed';
          const isCurrent = progressState === 'current';
          const isUpcoming = progressState === 'upcoming';

          return (
            <View key={step.key} style={styles.timelineStep}>
              <View
                style={[
                  styles.timelineIcon,
                  (isCompleted || isCurrent) && {
                    backgroundColor: isCurrent
                      ? statusPalette.accent
                      : statusPalette.surface,
                    borderColor: isCurrent
                      ? statusPalette.accent
                      : statusPalette.border,
                  },
                  isUpcoming && {
                    backgroundColor: colors.muted,
                    borderColor: colors.border,
                  },
                ]}
              >
                <Ionicons
                  name={step.icon}
                  size={16}
                  color={
                    isCurrent
                      ? '#FFF'
                      : isCompleted
                        ? statusPalette.accent
                        : colors.textSecondary
                  }
                />
              </View>
              <Text
                style={[
                  styles.timelineLabel,
                  {
                    color: isCurrent ? statusPalette.accent : colors.text,
                  },
                  isCurrent && styles.timelineLabelActive,
                ]}
                numberOfLines={1}
              >
                {step.label}
              </Text>
            </View>
          );
        })}
      </View>

      <View
        style={[
          styles.timelineSummary,
          {
            backgroundColor: statusPalette.surface,
            borderColor: statusPalette.border,
          },
        ]}
      >
        <Ionicons
          name={statusMeta.icon}
          size={18}
          color={statusPalette.accent}
        />
        <View style={styles.timelineSummaryCopy}>
          <Text
            style={[
              styles.timelineSummaryTitle,
              { color: statusPalette.accent },
            ]}
          >
            {statusMeta.label}
          </Text>
          <Text
            style={[
              styles.timelineSummaryDescription,
              { color: colors.textSecondary },
            ]}
          >
            {statusMeta.description}
          </Text>
        </View>
      </View>

      {deliveryGuidance && (
        <View
          style={[
            styles.guidanceBox,
            {
              borderTopColor: colors.border,
            },
          ]}
        >
          {deliveryGuidance.processingText ? (
            <View style={styles.guidanceRow}>
              <Ionicons
                name="time-outline"
                size={16}
                color={colors.textSecondary}
                style={styles.guidanceIcon}
              />
              <Text
                style={[styles.guidanceText, { color: colors.textSecondary }]}
              >
                {deliveryGuidance.processingText}
              </Text>
            </View>
          ) : null}
          {deliveryGuidance.deliveryText ? (
            <View style={styles.guidanceRow}>
              <Ionicons
                name="cube-outline"
                size={16}
                color={colors.textSecondary}
                style={styles.guidanceIcon}
              />
              <Text
                style={[styles.guidanceText, { color: colors.textSecondary }]}
              >
                {deliveryGuidance.deliveryText}
              </Text>
            </View>
          ) : null}
        </View>
      )}

      {Boolean(trackingNumber) && (
        <TouchableOpacity
          style={[styles.trackButton, { borderColor: BRAND.primary }]}
          onPress={onTrackOrder}
          accessibilityRole="button"
          accessibilityLabel="Track order"
        >
          <Ionicons name="location-outline" size={18} color={BRAND.primary} />
          <Text style={[styles.trackButtonText, { color: BRAND.primary }]}>
            Track Order
          </Text>
        </TouchableOpacity>
      )}
    </View>
  );
}
