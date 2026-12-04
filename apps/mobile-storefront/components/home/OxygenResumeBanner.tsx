import { router, useIsFocused } from 'expo-router';
import { useEffect, useState } from 'react';
import { AppState, Pressable, StyleSheet, Text } from 'react-native';
import { useTheme } from '@/hooks/useTheme';
import { getOxygenMobileProfile } from '@/lib/oxygen-mobile-profile';
import { supabase } from '@/lib/supabase';
import {
  type OxygenHomeResume,
  oxygenHomeResumeSchema,
} from '@/schemas/oxygen-home-resume';
import { trackEvent } from '@/services/analytics-core';
import { useAuthStore } from '@/stores/auth-store';

// Home shows the newest actionable order. Order details can reopen earlier orders.
export function OxygenResumeBanner() {
  const { colors } = useTheme();
  const focused = useIsFocused();
  const userId = useAuthStore((state) => state.user?.id);
  const customer = useAuthStore((state) => state.customer);
  const profile = getOxygenMobileProfile();
  const merchantId = profile?.merchantId;
  const environment = profile?.environment;
  const scope =
    userId &&
    customer?.user_id === userId &&
    customer.merchant_id === merchantId
      ? JSON.stringify([userId, customer.id, merchantId, environment])
      : null;
  const [result, setResult] = useState<{
    scope: string;
    application: OxygenHomeResume | null;
  } | null>(null);

  useEffect(() => {
    if (!focused || !scope || !merchantId || !environment) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let request: AbortController | undefined;
    const cancel = () => {
      clearTimeout(timer);
      request?.abort();
    };
    const schedule = () => {
      cancel();
      // Let the home feed render and begin its own requests first.
      const current = new AbortController();
      request = current;
      const read = async (retry: boolean) => {
        try {
          const { data, error } = await supabase
            .rpc('oxygen_home_resume', {
              p_merchant_id: merchantId,
              p_environment: environment,
            })
            .abortSignal(current.signal);
          if (current.signal.aborted) return;
          if (error) throw error;
          const parsed = oxygenHomeResumeSchema.safeParse(data);
          setResult({
            scope,
            application: parsed.success ? parsed.data : null,
          });
        } catch {
          if (current.signal.aborted) return;
          if (retry) {
            timer = setTimeout(() => void read(false), 1000);
            return;
          }
          setResult({ scope, application: null });
          trackEvent('oxygen_home_resume_lookup_failed');
        }
      };
      timer = setTimeout(() => void read(true), 400);
    };
    if (AppState.currentState === 'active') schedule();
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') schedule();
      else cancel();
    });
    return () => {
      cancel();
      subscription.remove();
    };
  }, [scope, merchantId, environment, focused]);

  const application =
    focused && result?.scope === scope ? result?.application : null;
  if (!application) return null;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Continue Oxygen application"
      accessibilityHint={
        application.needsBankLink
          ? 'Check your email for bank-linking instructions, then return to check for an update.'
          : 'Opens your saved checkout.'
      }
      onPress={() =>
        router.push({
          pathname: '/oxygen-checkout',
          params: { orderId: application.orderId },
        })
      }
      style={[
        styles.banner,
        { backgroundColor: colors.card, borderColor: colors.border },
      ]}
    >
      <Text style={[styles.title, { color: colors.text }]}>
        Continue Oxygen application
      </Text>
      <Text style={[styles.description, { color: colors.text }]}>
        {application.needsBankLink
          ? 'Check your email for Oxygen’s bank-linking instructions. Then return here to check for an update.'
          : 'Pick up where you left off and check for an update.'}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  banner: {
    borderWidth: 1,
    borderRadius: 14,
    marginHorizontal: 16,
    marginVertical: 8,
    padding: 14,
    gap: 4,
  },
  title: { fontSize: 16, fontWeight: '700' },
  description: { fontSize: 14, lineHeight: 20 },
});
