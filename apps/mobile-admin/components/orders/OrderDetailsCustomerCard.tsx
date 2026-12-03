import { BRAND_COLORS } from '@baci/shared';
import Ionicons from '@react-native-vector-icons/ionicons';
import {
  ActivityIndicator,
  Pressable,
  Text,
  TextInput,
  View,
} from 'react-native';
import type { ThemeColors } from '@/constants/theme';
import { orderDetailsOverviewStyles as styles } from './order-details-overview.styles';

interface OrderDetailsCustomerCardProps {
  colors: ThemeColors;
  customerEmail: string;
  customerName: string;
  customerPhone: string | null;
  isGeneratingReceipt: boolean;
  onCall: () => void;
  onEmail: () => void;
  onRiderPhoneChange: (value: string) => void;
  onSendOrderDetailsToRider: () => void;
  onSendReceipt: () => void;
  onSendRiderToCustomer: () => void;
  onWhatsApp: () => void;
  riderPhone: string;
  showPostShipmentActions: boolean;
}

export function OrderDetailsCustomerCard({
  colors,
  customerEmail,
  customerName,
  customerPhone,
  isGeneratingReceipt,
  onCall,
  onEmail,
  onRiderPhoneChange,
  onSendOrderDetailsToRider,
  onSendReceipt,
  onSendRiderToCustomer,
  onWhatsApp,
  riderPhone,
  showPostShipmentActions,
}: OrderDetailsCustomerCardProps) {
  const hasCustomerPhone = Boolean(customerPhone?.trim());

  return (
    <View
      style={[
        styles.card,
        { backgroundColor: colors.card, borderColor: colors.border },
      ]}
    >
      <Text style={[styles.cardTitle, { color: colors.text }]}>Customer</Text>

      <View style={styles.customerRow}>
        <View
          style={[
            styles.avatarPlaceholder,
            { backgroundColor: `${colors.primary}15` },
          ]}
        >
          <Text style={[styles.avatarText, { color: colors.primary }]}>
            {customerName?.[0]?.toUpperCase()}
          </Text>
        </View>
        <View style={styles.customerInfo}>
          <Text style={[styles.customerName, { color: colors.text }]}>
            {customerName}
          </Text>
          <Text
            style={[styles.customerDetail, { color: colors.textSecondary }]}
          >
            {customerEmail}
          </Text>
          <Text
            style={[styles.customerDetail, { color: colors.textSecondary }]}
          >
            {customerPhone}
          </Text>
        </View>
        <Pressable
          accessibilityLabel="Send receipt to customer"
          accessibilityRole="button"
          accessibilityState={{ busy: isGeneratingReceipt }}
          disabled={isGeneratingReceipt}
          onPress={onSendReceipt}
          style={[
            styles.receiptButton,
            {
              backgroundColor: colors.primaryLight,
              borderColor: colors.border,
              opacity: isGeneratingReceipt ? 0.65 : 1,
            },
          ]}
        >
          {isGeneratingReceipt ? (
            <ActivityIndicator color={colors.primary} size="small" />
          ) : (
            <Ionicons
              color={colors.primary}
              name="document-text-outline"
              size={18}
            />
          )}
          <Text style={[styles.receiptButtonText, { color: colors.primary }]}>
            {isGeneratingReceipt ? 'Generating...' : 'Receipt'}
          </Text>
        </Pressable>
      </View>

      <View style={styles.actionButtons}>
        <Pressable
          accessibilityLabel="Call customer"
          accessibilityRole="button"
          onPress={onCall}
          style={[
            styles.actionButton,
            { backgroundColor: colors.backgroundLight },
          ]}
        >
          <Ionicons color={colors.primary} name="call" size={20} />
          <Text style={[styles.actionButtonText, { color: colors.primary }]}>
            Call
          </Text>
        </Pressable>
        <Pressable
          accessibilityLabel="Message customer on WhatsApp"
          accessibilityRole="button"
          onPress={onWhatsApp}
          style={[
            styles.actionButton,
            { backgroundColor: colors.backgroundLight },
          ]}
        >
          <Ionicons
            color={BRAND_COLORS.whatsapp}
            name="logo-whatsapp"
            size={20}
          />
          <Text
            style={[styles.actionButtonText, { color: BRAND_COLORS.whatsapp }]}
          >
            WhatsApp
          </Text>
        </Pressable>
        <Pressable
          accessibilityLabel="Email customer"
          accessibilityRole="button"
          onPress={onEmail}
          style={[
            styles.actionButton,
            { backgroundColor: colors.backgroundLight },
          ]}
        >
          <Ionicons color={colors.textSecondary} name="mail" size={20} />
          <Text
            style={[styles.actionButtonText, { color: colors.textSecondary }]}
          >
            Email
          </Text>
        </Pressable>
      </View>

      {showPostShipmentActions ? (
        <View style={styles.riderActionGroup}>
          <Text style={[styles.riderFieldLabel, { color: colors.textMuted }]}>
            Dispatch rider WhatsApp
          </Text>
          <TextInput
            accessibilityLabel="Dispatch rider WhatsApp number"
            keyboardType="phone-pad"
            maxLength={20}
            onChangeText={(value) =>
              onRiderPhoneChange(
                value
                  .replace(/[^\d+]/g, '')
                  .replace(/(?!^)\+/g, '')
                  .slice(0, 20)
              )
            }
            placeholder="Enter rider number"
            placeholderTextColor={colors.textSecondary}
            style={[
              styles.riderPhoneInput,
              {
                backgroundColor: colors.backgroundLight,
                borderColor: colors.border,
                color: colors.text,
              },
            ]}
            textContentType="telephoneNumber"
            value={riderPhone}
          />
          <Pressable
            accessibilityLabel="Send order details to rider"
            accessibilityRole="button"
            onPress={onSendOrderDetailsToRider}
            style={[styles.primaryAction, { backgroundColor: colors.gold }]}
          >
            <Ionicons
              color={BRAND_COLORS.whatsapp}
              name="logo-whatsapp"
              size={20}
            />
            <Text style={[styles.primaryActionText, { color: colors.text }]}>
              Send Order Details to Rider
            </Text>
          </Pressable>
        </View>
      ) : null}

      {showPostShipmentActions && hasCustomerPhone ? (
        <Pressable
          accessibilityLabel="Share rider details with customer"
          accessibilityRole="button"
          onPress={onSendRiderToCustomer}
          style={[
            styles.secondaryAction,
            {
              backgroundColor: colors.backgroundLight,
              borderColor: `${colors.success}30`,
            },
          ]}
        >
          <Ionicons color={colors.success} name="share-social" size={20} />
          <Text style={[styles.secondaryActionText, { color: colors.success }]}>
            Share Rider Details With Customer
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}
