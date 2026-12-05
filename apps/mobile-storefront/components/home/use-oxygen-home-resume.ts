import { useEffect, useState } from 'react';
import { AppState } from 'react-native';
import { supabase } from '@/lib/supabase';
import {
  type OxygenHomeResume,
  oxygenHomeResumeSchema,
} from '@/schemas/oxygen-home-resume';
import { trackEvent } from '@/services/analytics-core';

export function useOxygenHomeResume(
  merchantId: string,
  environment: 'production' | 'staging'
): OxygenHomeResume | null {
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

  return application;
}
