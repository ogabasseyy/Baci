import Ionicons from '@react-native-vector-icons/ionicons';
import { Text, View } from 'react-native';
import { bankLinkingGuidance } from './bank-linking-guidance';
import { OxygenActionFooter } from './OxygenActionFooter';
import { OxygenButton, useOxygenColors } from './OxygenFormPrimitives';

export function OxygenWorkflowError({
  busy,
  capabilityUnavailable,
  statementLinkSent,
  existingBvn = false,
  providerMessage,
  rateLimited = false,
  onRefresh,
  onChooseAnotherPaymentMethod,
  onViewOrders,
  onContactSupport,
}: {
  busy: boolean;
  capabilityUnavailable: boolean;
  statementLinkSent: boolean;
  existingBvn?: boolean;
  providerMessage?: string;
  rateLimited?: boolean;
  onRefresh: () => void;
  onChooseAnotherPaymentMethod?: () => void;
  onViewOrders?: () => void;
  onContactSupport?: () => void;
}) {
  const colors = useOxygenColors();
  return (
    <View
      accessibilityRole="alert"
      style={{ gap: 16, alignItems: 'center', paddingVertical: 24 }}
    >
      <Ionicons name="alert-circle-outline" size={38} color={colors.primary} />
      <Text
        accessibilityRole="header"
        style={{
          fontSize: 23,
          fontWeight: '700',
          color: colors.text,
          textAlign: 'center',
        }}
      >
        {existingBvn
          ? 'Verification can’t be completed here'
          : statementLinkSent
            ? 'Check your email'
            : rateLimited
              ? 'Please wait a moment'
              : capabilityUnavailable
                ? 'Oxygen is temporarily unavailable'
                : 'We couldn’t confirm this step'}
      </Text>
      <Text
        style={{
          fontSize: 15,
          lineHeight: 23,
          color: colors.textSecondary,
          textAlign: 'center',
        }}
      >
        {existingBvn
          ? 'Oxygen found an existing BVN profile that cannot finish selfie verification on this application. Choose another payment method or contact support.'
          : statementLinkSent
            ? bankLinkingGuidance
            : rateLimited
              ? 'You’ve checked several times in a row. Wait a minute before checking your saved progress again.'
              : providerMessage
                ? `${providerMessage} Check your saved progress before trying again.`
                : 'Check your saved progress before trying again. You don’t need to restart your application.'}
      </Text>
      <OxygenActionFooter>
        {existingBvn ? (
          <>
            {onChooseAnotherPaymentMethod ? (
              <OxygenButton
                title="Choose another payment method"
                onPress={onChooseAnotherPaymentMethod}
              />
            ) : null}
            {onViewOrders ? (
              <OxygenButton
                title="View my orders"
                secondary
                onPress={onViewOrders}
              />
            ) : null}
            {onContactSupport ? (
              <OxygenButton
                title="Contact support"
                secondary
                onPress={onContactSupport}
              />
            ) : null}
          </>
        ) : (
          <OxygenButton
            title={busy ? 'Checking your progress…' : 'Check for an update'}
            loading={busy}
            onPress={onRefresh}
          />
        )}
        {statementLinkSent && !existingBvn && onViewOrders ? (
          <OxygenButton
            title="View my orders"
            secondary
            onPress={onViewOrders}
          />
        ) : null}
      </OxygenActionFooter>
    </View>
  );
}
