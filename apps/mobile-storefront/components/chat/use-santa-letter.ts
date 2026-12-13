import { router } from 'expo-router';
import { useSantaHoliday } from '@/hooks/use-santa-holiday';
import { useAuthStore } from '@/stores/auth-store';
import { useUIStore } from '@/stores/ui-store';

export function useSantaLetter() {
  const { phase, seasonYear, showSavingsBanner } = useSantaHoliday();
  const userId = useAuthStore((state) => state.user?.id);
  const festive = phase !== 'off';
  const hint = festive
    ? 'Ask a question or choose Write a letter to Santa in chat.'
    : null;
  const draftKey = `santa.${seasonYear}.${userId ?? 'guest'}`;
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
