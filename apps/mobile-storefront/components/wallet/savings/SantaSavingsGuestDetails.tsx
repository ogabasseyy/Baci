import { Pressable, Text } from 'react-native';
import { useSantaHoliday } from '@/hooks/use-santa-holiday';
import { useUIStore } from '@/stores/ui-store';
import { santaStyles as styles } from './santa-savings.styles';

export function SantaSavingsGuestDetails({ color }: { color: string }) {
  const { savingsChallengeEnded } = useSantaHoliday();
  return (
    <>
      <Text style={[styles.heading, { color }]}>7–25 December 2026</Text>
      <Text style={[styles.body, { color }]}>
        {savingsChallengeEnded
          ? 'The challenge has ended. Sign in to view your plan in Wallet.'
          : 'Save toward a device in your Wallet and write to Santa before the challenge ends. Sign in to check availability and join.'}
      </Text>
      <Pressable
        accessibilityRole="button"
        style={styles.option}
        onPress={() =>
          useUIStore.getState().openChat(undefined, 'savings-question')
        }
      >
        <Text style={[styles.body, { color, textAlign: 'center' }]}>
          Ask a question
        </Text>
      </Pressable>
    </>
  );
}
