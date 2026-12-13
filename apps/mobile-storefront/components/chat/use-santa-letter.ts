import { router } from 'expo-router';
import { useSantaHoliday } from '@/hooks/use-santa-holiday';
import { useAuthStore } from '@/stores/auth-store';
import { useUIStore } from '@/stores/ui-store';

export function useSantaLetter() {
  const { phase, showSavingsBanner } = useSantaHoliday();
  const userId = useAuthStore((state) => state.user?.id);
  const festive = phase !== 'off';
  const hint = festive
    ? 'Ask a question or choose Write a letter to Santa in chat.'
    : null;
  // The December season always ends before the UTC year changes.
  const draftKey = `santa.${new Date().getUTCFullYear()}.${userId ?? 'guest'}`;
  const letter = festive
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
  return {
    festive,
    hint,
    letter,
    sessionKey: festive ? draftKey : 'assistant',
  };
}
