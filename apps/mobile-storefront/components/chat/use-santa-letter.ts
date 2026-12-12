import { router } from 'expo-router';
import { useSantaHoliday } from '@/hooks/use-santa-holiday';
import { useAuthStore } from '@/stores/auth-store';
import { useUIStore } from '@/stores/ui-store';

export function useSantaLetter(wishRequested: boolean) {
  const { phase, showSavingsBanner } = useSantaHoliday();
  const userId = useAuthStore((state) => state.user?.id);
  const festive = phase !== 'off';
  const label = festive ? 'Write a letter to Santa' : 'Open chat assistant';
  const hint =
    phase === 'coming'
      ? 'Save a draft now and send it from 25 December, or ask a question.'
      : phase === 'wishes'
        ? 'Send a letter to Santa or ask a question.'
        : null;
  // The December season always ends before the UTC year changes.
  const draftKey = `santa.${new Date().getUTCFullYear()}.${userId ?? 'guest'}`;
  const letter =
    festive && wishRequested
      ? {
          draftKey,
          canSend: phase === 'wishes',
          onQuestion: () => useUIStore.getState().openChat(),
          onSavings: showSavingsBanner
            ? () => {
                useUIStore.getState().closeChat();
                router.push('/wallet/savings/santa');
              }
            : undefined,
        }
      : undefined;
  return { festive, label, hint, letter };
}
