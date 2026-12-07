import { ActivityIndicator, Pressable, Text } from 'react-native';
import Colors, { BRAND } from '@/constants/Colors';
import { payForMePayerStyles as styles } from './pay-for-me-payer.styles';

type ThemeColors = (typeof Colors)['light'];

export function PayForMeActionFooter({
  colors,
  errorMessage,
  isDisabled,
  submitting,
  ctaLabel,
  onPress,
}: {
  colors: ThemeColors;
  errorMessage: string | null;
  isDisabled: boolean;
  submitting: boolean;
  ctaLabel: string;
  onPress: () => void;
}) {
  return (
    <>
      {errorMessage ? (
        <Text
          accessibilityRole="alert"
          style={{ color: colors.error, fontSize: 13 }}
        >
          {errorMessage}
        </Text>
      ) : null}
      <Pressable
        accessibilityRole="button"
        disabled={isDisabled}
        onPress={onPress}
        style={[
          styles.ctaButton,
          { backgroundColor: BRAND.primary, opacity: isDisabled ? 0.6 : 1 },
        ]}
        testID="pfm-submit-button"
      >
        {submitting ? (
          <ActivityIndicator color={Colors.light.white} />
        ) : (
          <Text style={styles.ctaText}>{ctaLabel}</Text>
        )}
      </Pressable>
    </>
  );
}
