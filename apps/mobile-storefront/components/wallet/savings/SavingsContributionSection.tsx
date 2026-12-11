import { Pressable, Text, View } from 'react-native';
import { BRAND, palette } from '@/constants/Colors';
import { formatNgnCurrency } from '@/lib/format-ngn-currency';
import { daysUntil } from '../get-savings-pace';
import { SavingsAmountInput } from './SavingsAmountInput';
import { SavingsChoiceCards } from './SavingsChoiceCards';
import { SavingsIconLabel } from './SavingsIconLabel';
import { SavingsScheduleFields } from './SavingsScheduleFields';
import { SavingsTimelinePreview } from './SavingsTimelinePreview';
import {
  getQuickSavingsAmounts,
  getSantaTargetAmount,
  type QuickSavingsAmountChip,
} from './savings-quick-amounts';
import { LONG_PLAN_DAYS, timeToGo } from './savings-time-to-go';
import { startSavingsStyles as styles } from './start-savings.styles';
import type { StartSavingsColors } from './start-savings.types';
import type { StartSavingsController } from './start-savings-controller.types';
import {
  contributionAboveTargetMessage,
  HEAD_START_ABOVE_TARGET_MESSAGE,
} from './start-savings-controller.utils';

const HEAD_START_OPTIONS = [
  {
    value: true,
    label: 'Yes',
    accessibilityLabel: 'Initial contribution Yes',
    icon: 'flash-outline',
  },
  {
    value: false,
    label: 'No',
    accessibilityLabel: 'Initial contribution No',
    icon: 'calendar-outline',
  },
] as const;

/** Step 2: how often and how much, the timeline, and an optional head start. */
export function SavingsContributionSection({
  colors,
  controller,
}: {
  colors: StartSavingsColors;
  controller: StartSavingsController;
}) {
  const isLumpSum = Boolean(controller.isLumpSumMode);
  const santaTargetAmount = getSantaTargetAmount(
    controller.targetValue,
    controller.santaTargetPercent
  );
  const quickAmounts = getQuickSavingsAmounts({
    lumpSum: isLumpSum,
    maturityDate: controller.maturityDate,
    santaTargetPercent: controller.santaTargetPercent,
    startDate: controller.startDate,
    targetValue: controller.targetValue,
  });
  const tooBig = contributionAboveTargetMessage(
    controller.contributionValue,
    controller.targetValue
  );
  // Same rule the step's Continue uses: say why a head start blocks it.
  const headStartTooBig =
    !isLumpSum &&
    controller.initialContributionEnabled &&
    Number.isFinite(controller.effectiveInitialContribution) &&
    Number.isFinite(controller.targetValue) &&
    controller.targetValue > 0 &&
    controller.effectiveInitialContribution > controller.targetValue;
  const daysToGo = daysUntil(controller.maturityDate, new Date());
  const longPlan = daysToGo !== null && daysToGo > LONG_PLAN_DAYS;
  const modeOptions = [
    {
      value: false,
      label: controller.santaTargetPercent ? 'Save daily' : 'Save regularly',
      accessibilityLabel: 'Save regularly',
      icon: 'calendar-outline',
    },
    {
      value: true,
      label: 'Save at once',
      accessibilityLabel: 'Save at once',
      icon: 'flash-outline',
    },
  ] as const;
  const lumpSumInputValue =
    controller.initialContributionAmount || controller.contributionAmount;
  const activeAmount = isLumpSum
    ? controller.effectiveInitialContribution || controller.contributionValue
    : controller.contributionValue;

  return (
    <View style={styles.section}>
      {controller.sourceMode !== 'auto_debit' ? (
        <SavingsChoiceCards
          accessibilityLabel="Savings deposit style"
          colors={colors}
          options={modeOptions}
          selected={isLumpSum}
          onSelect={controller.setSavingsMode}
        />
      ) : null}
      {isLumpSum ? (
        <>
          {controller.santaTargetPercent ? (
            <View style={styles.section}>
              <Text style={[styles.sectionLabel, { color: colors.text }]}>
                One-time deposit · {controller.santaTargetPercent}% challenge
                target
              </Text>
              {santaTargetAmount !== null ? (
                <Text
                  style={[styles.subheading, { color: colors.textSecondary }]}
                >
                  Save {formatNgnCurrency(santaTargetAmount)} (
                  {controller.santaTargetPercent}%) by {controller.maturityDate}{' '}
                  to unlock your Santa letter.
                </Text>
              ) : null}
            </View>
          ) : null}
          <Text style={[styles.subheading, { color: colors.textSecondary }]}>
            Deposit one lump sum into your savings wallet now.
          </Text>
          <QuickAmountChips
            activeAmount={activeAmount}
            chips={quickAmounts}
            colors={colors}
            onSelect={(amount) => controller.setLumpSumAmount(String(amount))}
          />
          <SavingsAmountInput
            colors={colors}
            label="Lump sum deposit amount"
            value={lumpSumInputValue}
            onChangeText={controller.setLumpSumAmount}
          />
          {tooBig ? (
            <Text
              accessibilityRole="alert"
              style={[styles.fieldWarning, { color: colors.error }]}
            >
              {tooBig}
            </Text>
          ) : null}
        </>
      ) : (
        <>
          <SavingsScheduleFields colors={colors} controller={controller} />
          {controller.santaTargetPercent && santaTargetAmount !== null ? (
            <Text style={[styles.subheading, { color: colors.textSecondary }]}>
              Target to unlock Santa letter:{' '}
              {formatNgnCurrency(santaTargetAmount)} (
              {controller.santaTargetPercent}%)
            </Text>
          ) : null}
          <Text style={[styles.subheading, { color: colors.textSecondary }]}>
            {controller.santaTargetPercent
              ? 'Pick an amount you can save each day.'
              : `Pick an amount that works for you, ${controller.frequency}.`}
          </Text>
          <QuickAmountChips
            activeAmount={activeAmount}
            chips={quickAmounts}
            colors={colors}
            onSelect={(amount) =>
              controller.setContributionAmount(String(amount))
            }
          />
          <SavingsAmountInput
            colors={colors}
            label="Savings contribution amount"
            value={controller.contributionAmount}
            onChangeText={controller.setContributionAmount}
          />
          {tooBig ? (
            <Text
              accessibilityRole="alert"
              style={[styles.fieldWarning, { color: colors.error }]}
            >
              {tooBig}
            </Text>
          ) : !controller.santaTargetPercent ? (
            <SavingsTimelinePreview
              colors={colors}
              targetAmount={controller.targetValue}
              contributionAmount={controller.contributionValue}
              frequency={controller.frequency}
              maturityDate={controller.maturityDate}
              initialContributionEnabled={controller.initialContributionEnabled}
            />
          ) : null}
          {!controller.santaTargetPercent && !tooBig && longPlan ? (
            <Text
              accessibilityLiveRegion="polite"
              style={[styles.subheading, { color: colors.textSecondary }]}
            >
              {`This plan takes about ${timeToGo(daysToGo)}. Saving more each time gets you the phone sooner.`}
            </Text>
          ) : null}
          <SavingsIconLabel
            icon="rocket-outline"
            text="Want to give it a head start?"
            color={colors.text}
          />
          <Text style={[styles.subheading, { color: colors.textSecondary }]}>
            A little extra now gets you to your phone sooner.
          </Text>
          <SavingsChoiceCards
            accessibilityLabel="Give it a head start"
            colors={colors}
            options={HEAD_START_OPTIONS}
            selected={controller.initialContributionEnabled}
            onSelect={controller.setInitialContributionEnabled}
          />
          {controller.initialContributionEnabled ? (
            <SavingsAmountInput
              colors={colors}
              label="Initial contribution amount"
              value={controller.initialContributionAmount}
              onChangeText={controller.setInitialContributionAmount}
            />
          ) : null}
          {headStartTooBig ? (
            <Text
              accessibilityRole="alert"
              style={[styles.fieldWarning, { color: colors.error }]}
            >
              {HEAD_START_ABOVE_TARGET_MESSAGE}
            </Text>
          ) : null}
        </>
      )}
    </View>
  );
}

function QuickAmountChips({
  activeAmount,
  chips,
  colors,
  onSelect,
}: {
  activeAmount: number;
  chips: QuickSavingsAmountChip[];
  colors: StartSavingsColors;
  onSelect: (amount: number) => void;
}) {
  if (chips.length === 0) return null;

  return (
    <View style={styles.quickAmountRow}>
      {chips.map((chip) => {
        const selected = activeAmount === chip.amount;
        return (
          <Pressable
            key={`${chip.label}:${chip.amount}`}
            accessibilityRole="button"
            accessibilityLabel={
              chip.subtitle
                ? `Set amount to ${chip.label}, ${chip.subtitle}`
                : `Set amount to ${chip.label}`
            }
            accessibilityState={{ selected }}
            onPress={() => onSelect(chip.amount)}
            style={[
              styles.quickAmountChip,
              {
                backgroundColor: selected ? BRAND.primary : colors.card,
                borderColor: selected ? BRAND.primary : colors.border,
              },
            ]}
          >
            <Text
              style={[
                styles.quickAmountLabel,
                { color: selected ? palette.white : colors.text },
              ]}
            >
              {chip.label}
            </Text>
            {chip.subtitle ? (
              <Text
                style={[
                  styles.quickAmountSubtitle,
                  {
                    color: selected ? palette.white : colors.textSecondary,
                  },
                ]}
              >
                {chip.subtitle}
              </Text>
            ) : null}
          </Pressable>
        );
      })}
    </View>
  );
}
