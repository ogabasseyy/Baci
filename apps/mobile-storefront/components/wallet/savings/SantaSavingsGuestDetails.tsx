import { hasSantaSavingsChallengeEnded } from '@baci/shared/lib/santa-holiday';
import { Pressable, Text } from 'react-native';
import { useUIStore } from '@/stores/ui-store';
import { santaStyles as styles } from './santa-savings.styles';

export function SantaSavingsGuestDetails({ color }: { color: string }) {
  const ended = hasSantaSavingsChallengeEnded();
  return (
    <>
      <Text style={[styles.heading, { color }]}>7–25 December 2026</Text>
      <Text style={[styles.body, { color }]}>
        {ended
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
