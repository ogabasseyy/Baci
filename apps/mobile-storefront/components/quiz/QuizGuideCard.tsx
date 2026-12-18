import {
  getSuperQuizOfficialRules,
  SUPERQUIZ_ELIGIBILITY_SUMMARY,
  SUPERQUIZ_ENQUIRIES,
  SUPERQUIZ_FAQ,
  SUPERQUIZ_HOW_IT_WORKS_STEPS,
} from '@baci/shared/constants';
import Ionicons from '@react-native-vector-icons/ionicons';
import { useState } from 'react';
import {
  Alert,
  Linking,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { QUIZ_STAGE_COLORS } from './quiz-stage-colors';

export function QuizGuideCard() {
  const colors = QUIZ_STAGE_COLORS;
  const rules = getSuperQuizOfficialRules();
  const [rulesExpanded, setRulesExpanded] = useState(false);

  return (
    <View style={styles.shell} testID="quiz-guide-card">
      <View style={styles.headerRow}>
        <View style={styles.kicker}>
          <Ionicons
            color={colors.primaryForeground}
            name="sparkles"
            size={12}
          />
          <Text style={styles.kickerText}>HOW IT WORKS</Text>
        </View>
        <View style={styles.eligibilityPill}>
          <Text style={styles.eligibilityPillText}>FREE • 18+</Text>
        </View>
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
              <Text style={styles.stepKicker}>STEP 0{item.step}</Text>
              <Text style={styles.stepTitle}>{item.title}</Text>
              <Text style={styles.stepDescription}>{item.description}</Text>
            </View>
          </View>
        ))}
      </View>

      {SUPERQUIZ_FAQ.map(({ title, description }) => (
        <View key={title} style={styles.faq}>
          <Text accessibilityRole="header" style={styles.stepTitle}>
            {title}
          </Text>
          <Text style={styles.stepDescription}>{description}</Text>
        </View>
      ))}
      <Pressable
        accessibilityRole="link"
        onPress={() =>
          void Linking.openURL(SUPERQUIZ_ENQUIRIES).catch(() =>
            Alert.alert('SuperQuiz enquiries', 'Email support@ogabassey.com')
          )
        }
        style={styles.rulesToggle}
      >
        <Text style={styles.rulesHeading}>SuperQuiz enquiries</Text>
        <Ionicons name="mail-outline" size={18} color={colors.warning} />
      </Pressable>
      <View style={styles.rulesTicket}>
        <Pressable
          accessibilityLabel="Official rules and eligibility"
          accessibilityRole="button"
          accessibilityState={{ expanded: rulesExpanded }}
          onPress={() => setRulesExpanded((open) => !open)}
          style={styles.rulesToggle}
        >
          <View style={styles.rulesToggleCopy}>
            <Ionicons
              color={colors.warning}
              name="shield-checkmark-outline"
              size={18}
            />
            <Text style={styles.rulesHeading}>
              Official rules ({rules.length})
            </Text>
          </View>
          <Ionicons
            color={colors.warning}
            name={rulesExpanded ? 'chevron-up' : 'chevron-down'}
            size={20}
          />
        </Pressable>

        {rulesExpanded ? (
          <View style={styles.rulesList} testID="quiz-guide-rules-list">
            {rules.map((rule, index) => (
              <Text key={rule} style={styles.ruleText}>
                {index + 1}. {rule}
              </Text>
            ))}
          </View>
        ) : null}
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
  headerRow: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 8,
  },
  kicker: {
    alignItems: 'center',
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
  eligibilityPill: {
    backgroundColor: QUIZ_STAGE_COLORS.primaryLowOpacity,
    borderColor: QUIZ_STAGE_COLORS.border,
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  eligibilityPillText: {
    color: QUIZ_STAGE_COLORS.warning,
    fontFamily: 'Inter_700Bold',
    fontSize: 10,
    letterSpacing: 0.7,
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
    marginTop: 2,
  },
  stepRow: {
    alignItems: 'flex-start',
    backgroundColor: 'rgba(0, 0, 0, 0.16)',
    borderColor: QUIZ_STAGE_COLORS.border,
    borderRadius: 16,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 12,
    padding: 12,
  },
  stepBadge: {
    alignItems: 'center',
    backgroundColor: QUIZ_STAGE_COLORS.primary,
    borderRadius: 999,
    height: 28,
    justifyContent: 'center',
    width: 28,
  },
  stepBadgeText: {
    color: QUIZ_STAGE_COLORS.primaryForeground,
    fontFamily: 'Inter_800ExtraBold',
    fontSize: 13,
  },
  faq: { gap: 4 },
  stepBody: {
    flex: 1,
    gap: 2,
  },
  stepKicker: {
    color: QUIZ_STAGE_COLORS.warning,
    fontFamily: 'Inter_700Bold',
    fontSize: 10,
    letterSpacing: 0.8,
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
  rulesTicket: {
    borderColor: QUIZ_STAGE_COLORS.border,
    borderRadius: 16,
    borderStyle: 'dashed',
    borderWidth: 1,
    marginTop: 4,
    padding: 14,
  },
  rulesToggle: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    minHeight: 44,
  },
  rulesToggleCopy: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 8,
  },
  rulesHeading: {
    color: QUIZ_STAGE_COLORS.text,
    fontFamily: 'Inter_700Bold',
    fontSize: 14,
    lineHeight: 20,
  },
  rulesList: {
    gap: 8,
    marginTop: 12,
  },
  ruleText: {
    color: QUIZ_STAGE_COLORS.textSecondary,
    fontFamily: 'Inter_400Regular',
    fontSize: 13,
    lineHeight: 19,
  },
});
