import { negotiationCounterAmountLimits } from '@baci/shared';
import { useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  Text,
  TextInput,
  View,
} from 'react-native';
import type {
  NegotiationCardColors,
  NegotiationStatus,
} from './NegotiationCard';
import { negotiationCardStyles as styles } from './NegotiationCard.styles';

interface NegotiationDecisionControlsProps {
  actionLoading: boolean;
  actionsDisabled: boolean;
  colors: NegotiationCardColors;
  itemId: string;
  currency?: string;
  onCounterOffer?: (id: string, amount: number) => void;
  onAction: (id: string, status: 'accepted' | 'rejected') => void;
  status: NegotiationStatus;
}

function formatNegotiationStatus(status: NegotiationStatus): string {
  return status.charAt(0).toUpperCase() + status.slice(1);
}

export function NegotiationDecisionControls({
  actionLoading,
  actionsDisabled,
  colors,
  itemId,
  currency = 'NGN',
  onCounterOffer,
  onAction,
  status,
}: NegotiationDecisionControlsProps) {
  const [counterAmount, setCounterAmount] = useState('');
  const [showCounter, setShowCounter] = useState(false);
  const amountText = counterAmount.trim();
  const ungroupedAmountText = amountText.replace(/[ ,]/g, '');
  // A single comma before three digits may be a group separator or an
  // over-precision decimal. Require the merchant to disambiguate it.
  const ambiguousComma = /^[\d ]+,\d{3}$/.test(amountText);
  const decimalComma =
    amountText.length - amountText.lastIndexOf(',') - 1 <=
      negotiationCounterAmountLimits.fractionDigits &&
    /^(?:(?:\d+|\d{1,3}(?:[. ]\d{3})+),\d+|,\d+)$/.test(amountText);
  const decimalPoint =
    /^(?:(?:\d+|\d{1,3}(?:[, ]\d{3})+)(?:\.\d+)?|\.\d+)$/.test(amountText);
  const amount = Number(
    decimalComma
      ? amountText.replace(/[. ]/g, '').replace(',', '.')
      : ungroupedAmountText
  );
  const amountWithinLimits =
    amount > 0 && amount <= negotiationCounterAmountLimits.maxAmount;
  const canUseWholeAmount = ambiguousComma && amountWithinLimits;
  const fractionLength = amountText.split('.')[1]?.length ?? 0;
  const validAmount =
    !ambiguousComma &&
    (decimalComma ||
      (decimalPoint &&
        fractionLength <= negotiationCounterAmountLimits.fractionDigits)) &&
    amountWithinLimits;
  if (status !== 'pending') {
    return (
      <View style={{ gap: 8 }}>
        <View style={styles.statusOutcomeRow}>
          <Text
            style={[styles.statusOutcomeLabel, { color: colors.textSecondary }]}
          >
            Status
          </Text>
          <View
            style={[
              styles.statusOutcomeBadge,
              status === 'accepted' && {
                backgroundColor: colors.successLight,
              },
              status === 'rejected' && {
                backgroundColor: colors.errorLight,
              },
              status === 'countered' && {
                backgroundColor: colors.warningLight,
              },
            ]}
          >
            <Text
              style={[
                styles.statusOutcomeText,
                status === 'accepted' && { color: colors.success },
                status === 'rejected' && { color: colors.error },
                status === 'countered' && { color: colors.warning },
              ]}
            >
              {formatNegotiationStatus(status)}
            </Text>
          </View>
        </View>
        {status === 'countered' ? (
          <Text
            style={[styles.statusOutcomeLabel, { color: colors.textSecondary }]}
          >
            The customer can submit a new offer to continue negotiating.
          </Text>
        ) : null}
      </View>
    );
  }

  return (
    <View style={{ gap: 12 }}>
      {onCounterOffer ? (
        <>
          <Pressable
            accessibilityRole="button"
            disabled={actionsDisabled}
            onPress={() => setShowCounter(!showCounter)}
          >
            <Text style={{ color: colors.primary, paddingVertical: 12 }}>
              Counter Offer
            </Text>
          </Pressable>
          {showCounter ? (
            <View style={{ gap: 8 }}>
              <Text style={{ color: colors.textSecondary }}>
                Counter offer amount ({currency})
              </Text>
              <TextInput
                accessibilityLabel={`Counter offer amount (${currency})`}
                keyboardType="decimal-pad"
                value={counterAmount}
                onChangeText={setCounterAmount}
                editable={!actionsDisabled}
                style={{
                  color: colors.text,
                  borderColor: colors.border,
                  borderWidth: 1,
                  borderRadius: 8,
                  padding: 12,
                }}
              />
              {amountText && !validAmount ? (
                <Text
                  accessibilityLiveRegion="polite"
                  style={{ color: colors.error }}
                >
                  {canUseWholeAmount
                    ? 'Confirm the whole amount or enter up to two decimal places.'
                    : `Enter a positive amount up to ${currency} ${negotiationCounterAmountLimits.maxAmount.toLocaleString('en-US')} with at most ${negotiationCounterAmountLimits.fractionDigits} decimal places.`}
                </Text>
              ) : null}
              {canUseWholeAmount && !actionsDisabled ? (
                <Pressable
                  accessibilityRole="button"
                  onPress={() => setCounterAmount(ungroupedAmountText)}
                >
                  <Text style={{ color: colors.primary, paddingVertical: 12 }}>
                    Use {currency} {ungroupedAmountText} as a whole amount
                  </Text>
                </Pressable>
              ) : null}
              <Text style={{ color: colors.textSecondary }}>
                The customer will receive a push notification or email when
                available.
              </Text>
              <Pressable
                accessibilityRole="button"
                disabled={actionsDisabled || !validAmount}
                onPress={() => onCounterOffer(itemId, amount)}
                style={[
                  styles.actionButton,
                  { backgroundColor: colors.primary, flex: undefined },
                  (actionsDisabled || !validAmount) && styles.disabledButton,
                ]}
              >
                <Text style={{ color: colors.textOnPrimary }}>
                  {actionLoading ? 'Sending…' : 'Send Counter Offer'}
                </Text>
              </Pressable>
            </View>
          ) : null}
        </>
      ) : null}
      <View style={styles.actionRow}>
        <Pressable
          style={[
            styles.actionButton,
            styles.rejectButton,
            { borderColor: colors.border },
            (actionLoading || actionsDisabled) && styles.disabledButton,
          ]}
          onPress={() => onAction(itemId, 'rejected')}
          disabled={actionsDisabled}
        >
          {actionLoading ? (
            <ActivityIndicator size="small" color={colors.textSecondary} />
          ) : (
            <Text
              style={[styles.rejectButtonText, { color: colors.textSecondary }]}
            >
              Reject
            </Text>
          )}
        </Pressable>
        <Pressable
          style={[
            styles.actionButton,
            styles.acceptButton,
            { backgroundColor: colors.primary },
            (actionLoading || actionsDisabled) && styles.disabledButton,
          ]}
          onPress={() => onAction(itemId, 'accepted')}
          disabled={actionsDisabled}
        >
          {actionLoading ? (
            <ActivityIndicator size="small" color={colors.textOnPrimary} />
          ) : (
            <Text
              style={[styles.acceptButtonText, { color: colors.textOnPrimary }]}
            >
              Accept Offer
            </Text>
          )}
        </Pressable>
      </View>
    </View>
  );
}
