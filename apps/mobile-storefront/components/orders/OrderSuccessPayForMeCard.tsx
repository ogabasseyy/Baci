import {
  buildPayForMeShareMessage,
  buildPayForMeUrl,
  isValidPayForMeToken,
} from '@baci/shared/lib';
import Ionicons from '@react-native-vector-icons/ionicons';
import * as Clipboard from 'expo-clipboard';
import { useState } from 'react';
import { Pressable, Share, StyleSheet, Text, View } from 'react-native';
import Colors, { BRAND } from '@/constants/Colors';
import { CONFIG } from '@/lib/config';

type ThemeColors = (typeof Colors)['light'];

interface OrderSuccessPayForMeCardProps {
  colors: ThemeColors;
  isDark: boolean;
  orderNumber?: string;
  payForMeToken?: string;
}

const NON_SHAREABLE_PAY_FOR_ME_STATUSES = new Set([
  'paid',
  'bnpl_pending',
  'cancelled',
  'canceled',
  'failed',
  'abandoned',
  'expired',
  'declined',
  'reversed',
  'refunded',
]);

export function canSharePayForMeOrder(params: {
  paymentMethod?: string;
  isPaid?: boolean;
  paymentStatus?: string;
  payForMeToken?: string;
}): boolean {
  const normalizedStatus = (params.paymentStatus ?? '').trim().toLowerCase();
  return (
    params.paymentMethod === 'payforme' &&
    !params.isPaid &&
    !NON_SHAREABLE_PAY_FOR_ME_STATUSES.has(normalizedStatus) &&
    isValidPayForMeToken(params.payForMeToken)
  );
}

export function resolveMobileStorefrontOrigin(): string {
  const domain = CONFIG.MERCHANT_DOMAIN.trim()
    .replace(/^https?:\/\//i, '')
    .replace(/\/+$/, '');
  if (domain) return `https://${domain}`;
  return `https://${CONFIG.MERCHANT_SLUG || 'ogabassey'}.usebaci.com`;
}

export function OrderSuccessPayForMeCard({
  colors,
  isDark,
  orderNumber,
  payForMeToken,
}: OrderSuccessPayForMeCardProps) {
  const [copied, setCopied] = useState(false);

  if (!isValidPayForMeToken(payForMeToken)) {
    return null;
  }

  const linkUrl = buildPayForMeUrl({
    token: payForMeToken.trim(),
    origin: resolveMobileStorefrontOrigin(),
  });

  const handleCopy = async () => {
    try {
      await Clipboard.setStringAsync(linkUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      // Clipboard unavailable in restricted runtime.
    }
  };

  const handleShare = async () => {
    const message = buildPayForMeShareMessage({
      linkUrl,
      storeName: CONFIG.MERCHANT_SLUG === 'ogabassey' ? 'Ogabassey' : undefined,
      amountText: orderNumber ? `order #${orderNumber}` : '',
    });
    try {
      await Share.share({ message, url: linkUrl });
    } catch {
      // Share sheet cancelled or unavailable.
    }
  };

  return (
    <View
      testID="order-success-pay-for-me-card"
      style={[
        styles.card,
        {
          backgroundColor: colors.card,
          borderColor: isDark
            ? 'rgba(217, 59, 48, 0.35)'
            : `${BRAND.primary}30`,
        },
      ]}
    >
      <View style={styles.headerRow}>
        <Ionicons name="link-outline" size={18} color={BRAND.primary} />
        <Text style={[styles.title, { color: colors.text }]}>
          Share Pay for Me Link
        </Text>
      </View>
      <Text style={[styles.description, { color: colors.textSecondary }]}>
        Send this secure link to whoever is paying for you. They can choose to
        Pay in Full or Pay in Installments without seeing your private delivery
        address.
      </Text>
      <View
        style={[
          styles.linkBox,
          { backgroundColor: colors.background, borderColor: colors.border },
        ]}
      >
        <Text
          numberOfLines={2}
          selectable
          style={[styles.linkText, { color: colors.text }]}
        >
          {linkUrl}
        </Text>
      </View>
      <View style={styles.buttonRow}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Share payment link"
          onPress={() => void handleShare()}
          style={[styles.primaryButton, { backgroundColor: BRAND.primary }]}
          testID="pay-for-me-share-button"
        >
          <Ionicons
            name="share-social-outline"
            size={17}
            color={Colors.light.white}
          />
          <Text style={styles.primaryButtonText}>Share Link</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Copy payment link"
          onPress={() => void handleCopy()}
          style={[
            styles.secondaryButton,
            { borderColor: colors.border, backgroundColor: colors.background },
          ]}
          testID="pay-for-me-copy-button"
        >
          <Ionicons
            name={copied ? 'checkmark-outline' : 'copy-outline'}
            size={17}
            color={colors.text}
          />
          <Text style={[styles.secondaryButtonText, { color: colors.text }]}>
            {copied ? 'Copied' : 'Copy Link'}
          </Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    width: '100%',
    borderRadius: 16,
    borderWidth: 1,
    padding: 16,
    marginBottom: 16,
    gap: 10,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  title: {
    fontSize: 15,
    fontWeight: '700',
  },
  description: {
    fontSize: 13,
    lineHeight: 19,
  },
  linkBox: {
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  linkText: {
    fontSize: 12,
    fontFamily: 'SpaceMono',
  },
  buttonRow: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 2,
  },
  primaryButton: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderRadius: 12,
    paddingVertical: 12,
    paddingHorizontal: 12,
  },
  primaryButtonText: {
    color: Colors.light.white,
    fontSize: 14,
    fontWeight: '700',
  },
  secondaryButton: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderRadius: 12,
    borderWidth: 1,
    paddingVertical: 12,
    paddingHorizontal: 12,
  },
  secondaryButtonText: {
    fontSize: 14,
    fontWeight: '700',
  },
});
