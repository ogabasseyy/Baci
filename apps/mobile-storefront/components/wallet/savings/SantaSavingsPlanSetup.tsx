import { Redirect } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator, Button, Text, View } from 'react-native';
import {
  SANTA_TARGETS,
  type SantaPlanSetup,
  useSantaSavings,
} from '@/lib/santa-savings';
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

export function SantaSavingsPlanSetup({ target }: { target: string }) {
  const { campaign, merchantId, merchantSlug, userId } = useSantaSavings();
  const targetPercent = SANTA_TARGETS.find((value) => String(value) === target);
  const data = campaign.data;
  if (!userId || !targetPercent)
    return <Redirect href="/wallet/savings/santa" />;
  if (campaign.isError && !data) {
    return (
      <View style={santaStyles.screen}>
        <Text>Could not load your Santa plan.</Text>
        <Button title="Retry" onPress={() => void campaign.refetch()} />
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
        autoDebitEnabled: data.autoDebitEnabled,
      }}
    />
  );
}
