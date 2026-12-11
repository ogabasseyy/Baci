import { useNavigation } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { resolveRewardedAdModule } from '@/components/ads/rewarded-ad-module';
import { getQuizMobileAdsConfig } from '@/config/quiz-mobile-ads';
import {
  claimQuizRewardedBreakdownFlow,
  isQuizInterstitialFlowActive,
  isQuizRewardedFlowActive,
} from '@/lib/quiz-fullscreen-ownership';
import { isAdultDateOfBirth } from '@/schemas/date-of-birth';
import { trackEvent } from '@/services/analytics-core';
import {
  fetchQuizBreakdown,
  type QuizBreakdown,
  type QuizBreakdownScope,
} from '@/services/quiz-breakdown';
import { QuizServiceError } from '@/services/quiz-types';
import { useAuthStore } from '@/stores/auth-store';
import { isRewardedPlacementEnabled } from './is-rewarded-placement-enabled';
import { useQuizMobileAds } from './use-quiz-mobile-ads';
import { useRewardedAppState } from './use-rewarded-app-state';

const LOAD_TIMEOUT_MS = 30_000;
const REWARD_CALLBACK_GRACE_MS = 1_500;
// The native SDK should emit CLOSED after presentation. Bound ownership if
// the native ad is lost without delivering a terminal callback.
const PRESENTATION_TIMEOUT_MS = 5 * 60_000;
const PLACEMENT = 'quiz_results_answer_breakdown';

interface AdSession {
  cleanups: Array<() => void>;
  releaseOwnership: () => void;
  presented: boolean;
  settled: boolean;
}

/** The caller keys the component by account, event, and attempt. */
export function useQuizRewardedBreakdown(
  scope: QuizBreakdownScope,
  getCurrentUserId?: () => string | null
) {
  const { eventId, expectedUserId } = scope;
  const navigation = useNavigation();
  const [adFailed, setAdFailed] = useState(false);
  const [breakdown, setBreakdown] = useState<QuizBreakdown | null>(null);
  const [earned, setEarned] = useState(false);
  const [fetchStatus, setFetchStatus] = useState<
    'idle' | 'loading' | 'failed' | 'unavailable'
  >('idle');
  const [isWatching, setIsWatching] = useState(false);
  const mountedRef = useRef(false);
  const requestRef = useRef<AbortController | null>(null);
  const sessionRef = useRef<AdSession | null>(null);
  const offeredRef = useRef(false);
  const appStateRef = useRewardedAppState(sessionRef, (session) => {
    session.releaseOwnership();
    setIsWatching(false);
  });

  const dateOfBirth = useAuthStore((state) => state.customer?.date_of_birth);
  const config = getQuizMobileAdsConfig();
  const requested = Boolean(
    config.enabled && config.rewardedUnitId && isRewardedPlacementEnabled()
  );
  const ads = useQuizMobileAds({
    ageVerified: isAdultDateOfBirth(dateOfBirth),
    config,
    requested,
  });
  const mobileAds =
    requested && ads.enabled && ads.initialized && ads.canRequestAds
      ? resolveRewardedAdModule()
      : null;
  const isCurrentAccount = () =>
    !getCurrentUserId || getCurrentUserId() === expectedUserId;
  const available = Boolean(
    mobileAds && ads.rewardedUnitId && isCurrentAccount()
  );
  const canWatchAd = available && Boolean(breakdown) && !earned;

  useEffect(() => {
    if (!canWatchAd || offeredRef.current) return;
    offeredRef.current = true;
    trackEvent('quiz_rewarded_breakdown_offer_shown', {
      eventId,
      placement: PLACEMENT,
    });
  }, [canWatchAd, eventId]);

  useEffect(() => {
    mountedRef.current = true;
    const abandonPendingAd = () => {
      const session = sessionRef.current;
      if (!session || session.presented) return;
      sessionRef.current = null;
      session.cleanups.forEach((cleanup) => {
        cleanup();
      });
      session.releaseOwnership();
    };
    const unsubscribe = navigation.addListener('blur', () => {
      requestRef.current?.abort();
      setFetchStatus((status) => (status === 'loading' ? 'idle' : status));
      abandonPendingAd();
      if (!sessionRef.current) setIsWatching(false);
    });
    return () => {
      mountedRef.current = false;
      unsubscribe();
      requestRef.current?.abort();
      // Presented ads keep native ownership until they settle.
      abandonPendingAd();
    };
  }, [navigation]);

  const loadBreakdown = async () => {
    if (
      !available ||
      breakdown ||
      requestRef.current ||
      !navigation.isFocused() ||
      !isCurrentAccount()
    ) {
      return;
    }
    const controller = new AbortController();
    requestRef.current = controller;
    setFetchStatus('loading');
    try {
      const questions = await fetchQuizBreakdown(scope, controller.signal);
      if (!controller.signal.aborted && isCurrentAccount()) {
        setBreakdown(questions);
        setFetchStatus('idle');
      }
    } catch (error) {
      if (!controller.signal.aborted && isCurrentAccount()) {
        setFetchStatus(
          error instanceof QuizServiceError && error.status === 404
            ? 'unavailable'
            : 'failed'
        );
      }
    } finally {
      requestRef.current = null;
    }
  };

  const watchAd = () => {
    const unitId = ads.rewardedUnitId;
    if (
      !canWatchAd ||
      !unitId ||
      !mobileAds ||
      sessionRef.current ||
      !isCurrentAccount() ||
      !navigation.isFocused() ||
      appStateRef.current !== 'active' ||
      isQuizRewardedFlowActive()
    ) {
      return;
    }
    if (isQuizInterstitialFlowActive()) {
      setAdFailed(true);
      return;
    }

    const releaseOwnership = claimQuizRewardedBreakdownFlow();
    if (!releaseOwnership) return;
    setAdFailed(false);
    setIsWatching(true);
    const session: AdSession = {
      cleanups: [],
      releaseOwnership,
      presented: false,
      settled: false,
    };
    sessionRef.current = session;
    const matchesSession = () => sessionRef.current === session;
    let closed = false;
    const finish = () => {
      if (!matchesSession()) return;
      sessionRef.current = null;
      session.cleanups.forEach((cleanup) => {
        cleanup();
      });
      session.releaseOwnership();
      if (mountedRef.current) setIsWatching(false);
    };
    const fail = () => {
      if (!matchesSession() || closed) return;
      if (mountedRef.current && !session.settled && isCurrentAccount()) {
        trackEvent('quiz_rewarded_breakdown_failed', {
          eventId,
          placement: PLACEMENT,
        });
        setAdFailed(true);
      }
      finish();
    };

    const onClosed = () => {
      if (!matchesSession() || closed) return;
      closed = true;
      session.releaseOwnership();
      // Mediated networks can deliver EARNED_REWARD after CLOSED. Allow
      // that callback for this session before re-enabling a retry.
      if (session.settled || !session.presented || !mountedRef.current) {
        finish();
        return;
      }
      const rewardTimeout = setTimeout(finish, REWARD_CALLBACK_GRACE_MS);
      session.cleanups.push(() => clearTimeout(rewardTimeout));
    };

    try {
      const ad = mobileAds.RewardedAd.createForAdRequest(unitId);
      const loadTimeout = setTimeout(() => {
        if (!session.presented) fail();
      }, LOAD_TIMEOUT_MS);
      session.cleanups.push(() => clearTimeout(loadTimeout));
      session.cleanups.push(
        ad.addAdEventListener(mobileAds.AdEventType.CLOSED, onClosed)
      );
      session.cleanups.push(
        ad.addAdEventListener(mobileAds.AdEventType.ERROR, fail)
      );
      session.cleanups.push(
        ad.addAdEventListener(mobileAds.RewardedAdEventType.LOADED, () => {
          if (!matchesSession() || session.presented) return;
          if (
            !navigation.isFocused() ||
            appStateRef.current !== 'active' ||
            !isCurrentAccount()
          ) {
            finish();
            return;
          }
          clearTimeout(loadTimeout);
          session.presented = true;
          const presentationTimeout = setTimeout(fail, PRESENTATION_TIMEOUT_MS);
          session.cleanups.push(() => clearTimeout(presentationTimeout));
          trackEvent('quiz_rewarded_breakdown_started', {
            eventId,
            placement: PLACEMENT,
          });
          try {
            void ad.show().catch(fail);
          } catch {
            fail();
          }
        })
      );
      session.cleanups.push(
        ad.addAdEventListener(
          mobileAds.RewardedAdEventType.EARNED_REWARD,
          () => {
            if (
              !mountedRef.current ||
              !matchesSession() ||
              !session.presented ||
              session.settled ||
              !isCurrentAccount()
            ) {
              return;
            }
            session.settled = true;
            setEarned(true);
            trackEvent('quiz_rewarded_breakdown_earned', {
              eventId,
              placement: PLACEMENT,
            });
            if (closed) finish();
          }
        )
      );
      ad.load();
    } catch {
      fail();
    }
  };

  return {
    adFailed,
    available,
    breakdown: earned && isCurrentAccount() ? breakdown : null,
    canWatchAd,
    earned: earned && isCurrentAccount(),
    fetchStatus,
    isWatching,
    loadBreakdown,
    watchAd,
  };
}
