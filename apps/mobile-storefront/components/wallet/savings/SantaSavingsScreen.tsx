import { Image } from 'expo-image';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import AppKeyboardAwareScrollView from '@/components/ui/AppKeyboardAwareScrollView';
import { formatDateTimeDisplay } from '@/components/ui/format-date-time-display';
import { useColorScheme } from '@/components/useColorScheme';
import Colors from '@/constants/Colors';
import { SANTA_SAVINGS_PALETTE } from '@/constants/santa-savings-palette';
import { useSantaHoliday } from '@/hooks/use-santa-holiday';
import { isRedeemableSavingsStatus } from '@/lib/checkout-savings';
import { formatNgnCurrency } from '@/lib/format-ngn-currency';
import { useSantaSavings } from '@/lib/santa-savings';
import {
  formatSantaCampaignRange,
  formatSantaOpeningMessage,
  formatSantaScheduleTime,
} from '@/lib/santa-savings-dates';
import { SANTA_TARGETS, type SantaSavingsPlan } from '@/schemas/santa-savings';
import { SantaButton } from './SantaButton';
import { SantaSavingsGuestDetails } from './SantaSavingsGuestDetails';
import { SantaSavingsGuide } from './SantaSavingsGuide';
import { SantaSavingsLetter } from './SantaSavingsLetter';
import { santaStyles as styles } from './santa-savings.styles';

export function SantaSavingsScreen() {
  const router = useRouter();
  const { savingsChallengeEnded } = useSantaHoliday();
  const { campaign, isAuthInitialized, userId, merchantId, merchantSlug } =
    useSantaSavings(true);
  const colors = Colors[useColorScheme() ?? 'light'];
  const [target, setTarget] = useState<number>(80);
  const [draftKey, setDraftKey] = useState<string | null>(null);
  const signedOut = isAuthInitialized && !userId;
  const data = userId ? campaign.data : undefined;
  const plan = data?.plan;
  const isClosed = data?.phase === 'closed';
  const isOpen = data?.phase === 'open';
  const canManageClosedPlan =
    isClosed &&
    plan?.goalStatus !== undefined &&
    isRedeemableSavingsStatus(plan.goalStatus);
  const terminalMessage =
    plan?.goalStatus === 'cancelled'
      ? 'Your Santa savings plan was cancelled.'
      : plan?.goalStatus === 'spent'
        ? 'The savings in this plan have been used.'
        : null;
  const closingTime = formatSantaScheduleTime(data?.closesAt);
  const schedule =
    data?.phase === 'disabled'
      ? null
      : closingTime
        ? `${isClosed ? 'Closed' : 'Closes'} ${closingTime}`
        : formatSantaCampaignRange(data?.opensOn, data?.deadline);
  const letterKey =
    userId && plan && !terminalMessage && isOpen
      ? `${merchantId ?? merchantSlug}:${userId}:${plan.goalId}`
      : null;
  const message = campaign.isError
    ? 'Could not load the challenge. Try again.'
    : data?.phase === 'upcoming'
      ? formatSantaOpeningMessage(data.opensAt, data.opensOn)
      : isClosed
        ? 'The challenge has ended.'
        : data?.phase === 'disabled'
          ? 'The challenge is unavailable.'
          : 'Loading the challenge…';
  return (
    <AppKeyboardAwareScrollView contentContainerStyle={styles.screen}>
      <View style={styles.banner}>
        <View style={styles.bannerCopy}>
          <Text accessibilityRole="header" style={styles.bannerTitle}>
            Santa Savings Challenge
          </Text>
          {schedule ? (
            <Text style={styles.bannerSubtitle}>{schedule}</Text>
          ) : null}
        </View>
        <Image
          accessibilityIgnoresInvertColors
          contentFit="contain"
          source={require('@/assets/images/campaigns/santa-savings-illustration.webp')}
          style={styles.artwork}
        />
      </View>
      {data?.phase === 'open' && data.deadline && !schedule ? (
        <Text style={[styles.note, { color: colors.text }]}>
          {`The challenge runs through ${formatDateTimeDisplay(data.deadline, 'date')}, Lagos time.`}
        </Text>
      ) : null}
      {plan ? (
        <View style={[styles.panel, { backgroundColor: colors.card }]}>
          <Text style={[styles.heading, { color: colors.text }]}>
            {plan.device}
          </Text>
          {terminalMessage ? (
            <Text style={[styles.body, { color: colors.text }]}>
              {terminalMessage} You can no longer add savings or send a letter
              for this plan.
            </Text>
          ) : !isClosed ? (
            <PlanProgress plan={plan} color={colors.text} />
          ) : null}
          {plan.decision ? (
            <>
              <Text
                accessibilityRole="alert"
                style={[styles.body, { color: colors.text }]}
              >
                {plan.decision === 'approved'
                  ? 'Your letter was approved. The Ogabassey team will follow up.'
                  : 'Your letter was sent to the Ogabassey team for review.'}
              </Text>
              {isClosed && plan.verifiedAmount !== null ? (
                <Text style={[styles.body, { color: colors.text }]}>
                  {formatNgnCurrency(plan.verifiedAmount)} verified when your
                  letter was submitted.
                </Text>
              ) : null}
            </>
          ) : terminalMessage ? null : isOpen && campaign.isError ? (
            <SantaButton
              label="Check savings status"
              disabled={campaign.isFetching}
              onPress={() => void campaign.refetch()}
            />
          ) : isOpen && plan.canWrite ? (
            <SantaButton
              label="Write to Santa"
              disabled={campaign.isFetching}
              onPress={() => setDraftKey(letterKey)}
            />
          ) : (
            <Text style={[styles.body, { color: colors.text }]}>
              {isClosed
                ? 'The letter deadline has passed.'
                : 'Reach your challenge target to unlock your letter.'}
            </Text>
          )}
          {canManageClosedPlan ||
          (isOpen &&
            !terminalMessage &&
            !plan.decision &&
            plan.saved < plan.devicePrice) ? (
            <SantaButton
              label={
                canManageClosedPlan
                  ? 'Manage plan in Wallet'
                  : 'Open savings in Wallet'
              }
              onPress={() =>
                router.push({
                  pathname: '/wallet',
                  params: { action: 'savings', savingsGoalId: plan.goalId },
                })
              }
            />
          ) : null}
          {letterKey && draftKey === letterKey && userId ? (
            <SantaSavingsLetter
              key={letterKey}
              plan={plan}
              identity={{ merchantId, merchantSlug, userId }}
              onClose={() => setDraftKey(null)}
              onRefresh={async () => {
                const { data: latest } = await campaign.refetch({
                  cancelRefetch: true,
                  throwOnError: true,
                });
                const latestPlan = latest?.plan;
                return Boolean(
                  latest?.phase === 'open' &&
                    latestPlan &&
                    latestPlan.goalId === plan.goalId &&
                    latestPlan.canWrite &&
                    !latestPlan.decision &&
                    latestPlan.goalStatus !== 'cancelled' &&
                    latestPlan.goalStatus !== 'spent'
                );
              }}
            />
          ) : null}
        </View>
      ) : isOpen && !campaign.isError ? (
        <View style={[styles.panel, { backgroundColor: colors.card }]}>
          <Text style={[styles.heading, { color: colors.text }]}>
            Wish for a device
          </Text>
          <Text style={[styles.body, { color: colors.text }]}>
            Pick a savings target to unlock your letter. Save 95% of the device
            price for automatic approval. One plan per customer.
          </Text>
          <View style={styles.actions}>
            {SANTA_TARGETS.map((percent) => (
              <Pressable
                key={percent}
                accessibilityRole="button"
                accessibilityLabel={`${percent}% savings target`}
                accessibilityState={{ selected: percent === target }}
                onPress={() => setTarget(percent)}
                style={[
                  styles.option,
                  {
                    borderColor:
                      percent === target
                        ? SANTA_SAVINGS_PALETTE.highlight
                        : colors.border,
                  },
                ]}
              >
                <Text style={{ color: colors.text }}>{percent}%</Text>
              </Pressable>
            ))}
          </View>
          <SantaButton
            label="Choose your device"
            onPress={() =>
              router.push({
                pathname: '/wallet/savings/start',
                params: { santaTarget: String(target) },
              })
            }
          />
        </View>
      ) : (
        <View style={[styles.panel, { backgroundColor: colors.card }]}>
          {signedOut ? (
            <SantaSavingsGuestDetails color={colors.text} />
          ) : (
            <Text style={[styles.body, { color: colors.text }]}>{message}</Text>
          )}
          {signedOut ? (
            <SantaButton
              label="Sign in"
              onPress={() =>
                router.push({
                  pathname: '/auth/login',
                  params: { returnTo: '/wallet/savings/santa' },
                })
              }
            />
          ) : userId && campaign.isError ? (
            <SantaButton
              label="Retry"
              onPress={() => void campaign.refetch()}
            />
          ) : null}
        </View>
      )}
      {(signedOut
        ? !savingsChallengeEnded
        : isOpen || data?.phase === 'upcoming') && (
        <SantaSavingsGuide color={colors.text} backgroundColor={colors.card} />
      )}
    </AppKeyboardAwareScrollView>
  );
}

function PlanProgress({
  plan,
  color,
}: {
  plan: SantaSavingsPlan;
  color: string;
}) {
  const progress = Math.min(100, (plan.saved / plan.devicePrice) * 100);
  return (
    <>
      <Text style={[styles.amount, { color }]}>
        {formatNgnCurrency(plan.saved)} saved
      </Text>
      <View
        accessibilityLabel="Savings progress"
        accessibilityRole="progressbar"
        accessibilityValue={{ min: 0, max: 100, now: Math.floor(progress) }}
        style={styles.track}
      >
        <View style={[styles.progress, { width: `${progress}%` }]} />
      </View>
      <Text style={[styles.body, { color }]}>
        {plan.targetPercent}% target · {formatNgnCurrency(plan.target)}
      </Text>
    </>
  );
}
