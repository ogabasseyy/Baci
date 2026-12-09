import {
  getSuperQuizOfficialRules,
  SUPERQUIZ_ELIGIBILITY_SUMMARY,
  SUPERQUIZ_HOW_IT_WORKS_STEPS,
} from '@baci/shared/constants';
import Ionicons from '@react-native-vector-icons/ionicons';
import { StyleSheet, Text, View } from 'react-native';
import { QUIZ_STAGE_COLORS } from './quiz-stage-colors';

export function QuizGuideCard() {
  const colors = QUIZ_STAGE_COLORS;
  const rules = getSuperQuizOfficialRules();

  return (
    <View style={styles.shell} testID="quiz-guide-card">
      <View style={styles.kicker}>
        <Ionicons
          color={colors.primaryForeground}
          name="help-circle-outline"
          size={14}
        />
        <Text style={styles.kickerText}>HOW IT WORKS &amp; RULES</Text>
      </View>

      <Text accessibilityRole="header" style={styles.heading}>
        How Santa&apos;s SuperQuiz works
      </Text>
      <Text style={styles.summary}>{SUPERQUIZ_ELIGIBILITY_SUMMARY}</Text>

      <View style={styles.stepsList}>
        {SUPERQUIZ_HOW_IT_WORKS_STEPS.map((item) => (
          <View key={item.step} style={styles.stepRow}>
            <View style={styles.stepBadge}>
              <Text style={styles.stepBadgeText}>{item.step}</Text>
            </View>
            <View style={styles.stepBody}>
              <Text style={styles.stepTitle}>{item.title}</Text>
              <Text style={styles.stepDescription}>{item.description}</Text>
            </View>
          </View>
        ))}
      </View>

      <View style={styles.divider} />

      <Text accessibilityRole="header" style={styles.rulesHeading}>
        Official rules (18+)
      </Text>
      <View style={styles.rulesList}>
        {rules.map((rule, index) => (
          <Text key={rule} style={styles.ruleText}>
            {index + 1}. {rule}
          </Text>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  shell: {
    backgroundColor: QUIZ_STAGE_COLORS.card,
    borderColor: QUIZ_STAGE_COLORS.border,
    borderRadius: 24,
    borderWidth: 1,
    gap: 12,
    marginBottom: 16,
    padding: 20,
  },
  kicker: {
    alignItems: 'center',
    alignSelf: 'flex-start',
    backgroundColor: QUIZ_STAGE_COLORS.primary,
    borderRadius: 999,
    flexDirection: 'row',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  kickerText: {
    color: QUIZ_STAGE_COLORS.primaryForeground,
    fontFamily: 'Inter_700Bold',
    fontSize: 10,
    letterSpacing: 0.8,
  },
  heading: {
    color: QUIZ_STAGE_COLORS.text,
    fontFamily: 'Inter_800ExtraBold',
    fontSize: 20,
    lineHeight: 26,
  },
  summary: {
    color: QUIZ_STAGE_COLORS.textSecondary,
    fontFamily: 'Inter_500Medium',
    fontSize: 13,
    lineHeight: 19,
  },
  stepsList: {
    gap: 12,
    marginTop: 4,
  },
  stepRow: {
    alignItems: 'flex-start',
    flexDirection: 'row',
    gap: 12,
  },
  stepBadge: {
    alignItems: 'center',
    backgroundColor: QUIZ_STAGE_COLORS.primaryLowOpacity,
    borderColor: QUIZ_STAGE_COLORS.primary,
    borderRadius: 999,
    borderWidth: 1,
    height: 26,
    justifyContent: 'center',
    width: 26,
  },
  stepBadgeText: {
    color: QUIZ_STAGE_COLORS.primary,
    fontFamily: 'Inter_700Bold',
    fontSize: 12,
  },
  stepBody: {
    flex: 1,
    gap: 2,
  },
  stepTitle: {
    color: QUIZ_STAGE_COLORS.text,
    fontFamily: 'Inter_700Bold',
    fontSize: 14,
    lineHeight: 19,
  },
  stepDescription: {
    color: QUIZ_STAGE_COLORS.textSecondary,
    fontFamily: 'Inter_400Regular',
    fontSize: 13,
    lineHeight: 18,
  },
  divider: {
    backgroundColor: QUIZ_STAGE_COLORS.border,
    height: 1,
    marginVertical: 4,
  },
  rulesHeading: {
    color: QUIZ_STAGE_COLORS.text,
    fontFamily: 'Inter_700Bold',
    fontSize: 15,
    lineHeight: 20,
  },
  rulesList: {
    gap: 8,
  },
  ruleText: {
    color: QUIZ_STAGE_COLORS.textSecondary,
    fontFamily: 'Inter_400Regular',
    fontSize: 13,
    lineHeight: 19,
  },
});
