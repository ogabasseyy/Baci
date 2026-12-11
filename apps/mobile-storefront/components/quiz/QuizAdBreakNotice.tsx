import { StyleSheet, Text, View } from 'react-native';
import { QUIZ_STAGE_COLORS } from './quiz-stage-colors';

// Give shoppers time to lift a finger before the loaded ad appears.
export const QUIZ_AD_BREAK_NOTICE_MS = 1_500;

export function QuizAdBreakNotice({ results = false }: { results?: boolean }) {
  const message = results
    ? 'Your results will be here when the ad ends.'
    : 'Your place in the quiz is saved.';
  return (
    <View
      accessible
      accessibilityLabel={`Short ad break. ${message}`}
      accessibilityLiveRegion="polite"
      accessibilityRole="alert"
      accessibilityViewIsModal
      onStartShouldSetResponder={() => true}
      style={styles.cover}
      testID="quiz-ad-break-notice"
    >
      <Text style={styles.title}>Short ad break</Text>
      <Text style={styles.body}>{message}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  cover: {
    alignItems: 'center',
    backgroundColor: QUIZ_STAGE_COLORS.background,
    bottom: 0,
    gap: 8,
    justifyContent: 'center',
    left: 0,
    padding: 24,
    position: 'absolute',
    right: 0,
    top: 0,
  },
  title: {
    color: QUIZ_STAGE_COLORS.text,
    fontSize: 24,
    fontWeight: '900',
    textAlign: 'center',
  },
  body: {
    color: QUIZ_STAGE_COLORS.textSecondary,
    fontSize: 15,
    lineHeight: 21,
    textAlign: 'center',
  },
});
