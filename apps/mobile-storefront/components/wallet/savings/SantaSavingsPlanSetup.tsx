import { Redirect, useRouter } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator, Button, Text, View } from 'react-native';
import { useColorScheme } from '@/components/useColorScheme';
import Colors from '@/constants/Colors';
import { type SantaPlanSetup, useSantaSavings } from '@/lib/santa-savings';
import { SANTA_TARGETS } from '@/schemas/santa-savings';
import { LegacyStartSavingsScreen } from './LegacyStartSavingsScreen';
import { santaStyles } from './santa-savings.styles';

function ActiveSetup({
  hasPlan,
  santa,
}: {
  hasPlan: boolean;
  santa: SantaPlanSetup;
}) {
  // A background refresh can find the new plan before the form shows its receipt.
  const [startedWithoutPlan] = useState(!hasPlan);
  return startedWithoutPlan ? (
    <LegacyStartSavingsScreen santa={santa} />
  ) : (
    <Redirect href="/wallet/savings/santa" />
  );
}

export function SantaSavingsPlanSetup({ target }: { target: string | null }) {
  const router = useRouter();
  const colors = Colors[useColorScheme()];
  // A direct setup link can have no campaign screen underneath it to refresh
  // the Lagos date while the shopper is on the form.
  const { campaign, isAuthInitialized, merchantId, merchantSlug, userId } =
    useSantaSavings(true);
  const targetPercent = SANTA_TARGETS.find((value) => String(value) === target);
  const data = campaign.data;
  if (!isAuthInitialized)
    return <ActivityIndicator accessibilityLabel="Loading Santa plan" />;
  if (!targetPercent) {
    return (
      <View style={santaStyles.screen}>
        <Text accessibilityRole="alert" style={{ color: colors.text }}>
          This link has an invalid savings target. Choose a target on the Santa
          Savings Challenge screen.
        </Text>
        <Button
          title="Back to the challenge"
          onPress={() => router.replace('/wallet/savings/santa')}
        />
      </View>
    );
  }
  if (!userId) return <Redirect href="/wallet/savings/santa" />;
  // A failed refresh can still carry an older open campaign in the cache.
  if (campaign.isError) {
    return (
      <View style={santaStyles.screen}>
        <Text accessibilityRole="alert" style={{ color: colors.text }}>
          Could not load your Santa plan.
        </Text>
        <Button
          disabled={campaign.isFetching}
          title="Retry"
          onPress={() => void campaign.refetch()}
        />
      </View>
    );
  }
  if (!data)
    return <ActivityIndicator accessibilityLabel="Loading Santa plan" />;
  if (data.phase !== 'open' || !data.today || !data.deadline) {
    return <Redirect href="/wallet/savings/santa" />;
  }
  return (
    <ActiveSetup
      key={`${merchantId ?? merchantSlug}:${userId}:${targetPercent}`}
      hasPlan={Boolean(data.plan)}
      santa={{
        targetPercent,
        today: data.today,
        deadline: data.deadline,
        closesAt: data.closesAt,
        autoDebitEnabled: data.autoDebitEnabled,
      }}
    />
  );
}
