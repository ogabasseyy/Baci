import { useEffect, useState } from 'react';
import { AppState } from 'react-native';
import { classifyFetchFailure } from '@/lib/fetch-failure-classification';
import { supabase } from '@/lib/supabase';
import {
  type OxygenHomeResume,
  oxygenHomeResumeSchema,
} from '@/schemas/oxygen-home-resume';
import { trackEvent } from '@/services/analytics-core';

const oxygenHomeResumeResponse = oxygenHomeResumeSchema.nullable();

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
        let reason: 'request_failed' | 'invalid_response' = 'request_failed';
        try {
          if (typeof supabase.auth?.getSession === 'function') {
            const { data: sessionData, error: sessionError } =
              await supabase.auth.getSession();
            if (current.signal.aborted) return;
            if (sessionError) throw sessionError;
            if (!sessionData?.session?.access_token) {
              setApplication(null);
              return;
            }
          }
          const { data, error } = await supabase
            .rpc('oxygen_home_resume', {
              p_merchant_id: merchantId,
              p_environment: environment,
            })
            .abortSignal(current.signal);
          if (current.signal.aborted) return;
          if (error) throw error;
          const parsed = oxygenHomeResumeResponse.safeParse(data);
          if (!parsed.success) {
            reason = 'invalid_response';
            throw parsed.error;
          }
          setApplication(parsed.data);
        } catch (error: unknown) {
          if (current.signal.aborted) return;
          // callerAborted: false — the guard above already returned for our
          // own aborts, so an abort-like failure here is a transport
          // interruption on an active screen and should retry as network.
          const classified = classifyFetchFailure(error, {
            callerAborted: false,
          });
          if (retry) {
            timer = setTimeout(() => void read(false), 1000);
            return;
          }
          setApplication(null);
          trackEvent('oxygen_home_resume_lookup_failed', {
            error_category: classified.category,
            reason,
          });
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
