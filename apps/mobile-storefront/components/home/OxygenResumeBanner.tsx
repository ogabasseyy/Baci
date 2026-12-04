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
  const focused = useIsFocused();
  const userId = useAuthStore((state) => state.user?.id);
  const customer = useAuthStore((state) => state.customer);
  const profile = getOxygenMobileProfile();
  if (
    !focused ||
    !profile ||
    !userId ||
    customer?.user_id !== userId ||
    customer.merchant_id !== profile.merchantId
  )
    return null;

  return (
    <ScopedOxygenResumeBanner
      key={JSON.stringify([
        userId,
        customer.id,
        profile.merchantId,
        profile.environment,
      ])}
      merchantId={profile.merchantId}
      environment={profile.environment}
    />
  );
}

function ScopedOxygenResumeBanner({
  merchantId,
  environment,
}: {
  merchantId: string;
  environment: 'production' | 'staging';
}) {
  const { colors } = useTheme();
  const [application, setApplication] = useState<OxygenHomeResume | null>(null);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let request: AbortController | undefined;
    const cancel = () => {
      clearTimeout(timer);
      request?.abort();
    };
    const schedule = () => {
      cancel();
      setApplication(null);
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
          setApplication(parsed.success ? parsed.data : null);
        } catch {
          if (current.signal.aborted) return;
          if (retry) {
            timer = setTimeout(() => void read(false), 1000);
            return;
          }
          setApplication(null);
          trackEvent('oxygen_home_resume_lookup_failed');
        }
      };
      timer = setTimeout(() => void read(true), 400);
    };
    if (AppState.currentState === 'active') schedule();
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') schedule();
      else {
        cancel();
        setApplication(null);
      }
    });
    return () => {
      cancel();
      subscription.remove();
    };
  }, [merchantId, environment]);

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
