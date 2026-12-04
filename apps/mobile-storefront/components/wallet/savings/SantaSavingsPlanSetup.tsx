import { Redirect } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator, Button, Text, View } from 'react-native';
import { SANTA_TARGETS, useSantaSavings } from '@/lib/santa-savings';
import { LegacyStartSavingsScreen } from './LegacyStartSavingsScreen';
import { santaStyles } from './santa-savings.styles';

export function SantaSavingsPlanSetup({ target }: { target: string }) {
  const { campaign, merchantId, merchantSlug, userId } = useSantaSavings();
  const [startedEnrollment, setStartedEnrollment] = useState<string | null>(
    null
  );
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
  const enrollment = `${merchantId ?? merchantSlug}:${userId}:${targetPercent}`;
  if (
    data.phase !== 'open' ||
    (data.plan && startedEnrollment !== enrollment) ||
    !data.today ||
    !data.deadline
  ) {
    return <Redirect href="/wallet/savings/santa" />;
  }
  // A background campaign refresh may see the newly created plan before the
  // savings form finishes. Keep the form mounted so it can show its receipt.
  if (startedEnrollment !== enrollment) setStartedEnrollment(enrollment);
  return (
    <LegacyStartSavingsScreen
      key={userId}
      santa={{
        targetPercent,
        today: data.today,
        deadline: data.deadline,
        autoDebitEnabled: data.autoDebitEnabled,
      }}
    />
  );
}
