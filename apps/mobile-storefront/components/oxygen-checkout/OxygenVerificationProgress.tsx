import { useEffect, useState } from 'react';
import { ActivityIndicator, Text, View } from 'react-native';
import { useTheme } from '@/hooks/useTheme';
import { oxygenPresentation as styles } from './oxygen-presentation';

const labels = {
  bvn: 'Checking your BVN',
  status: 'Checking verification status',
  eligibility: 'Checking your payment options',
  nin: 'Validating your NIN',
};
export function OxygenVerificationProgress({
  operation,
  title,
  description,
}: {
  operation: keyof typeof labels;
  title?: string;
  description?: string;
}) {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    setSlow(false);
    if (operation !== 'eligibility') return;
    const timer = setTimeout(() => setSlow(true), 40000);
    return () => clearTimeout(timer);
  }, [operation]);
  const { colors } = useTheme();
  return (
    <View style={styles.section} accessibilityLiveRegion="polite">
      <ActivityIndicator color={colors.primary} />
      <Text style={[styles.title, { color: colors.text }]}>
        {slow
          ? 'Oxygen is still checking your bank details…'
          : (title ?? labels[operation])}
      </Text>
      <Text style={{ color: colors.text }}>
        {description ??
          'Your progress is saved while Oxygen confirms this step.'}
      </Text>
    </View>
  );
}
