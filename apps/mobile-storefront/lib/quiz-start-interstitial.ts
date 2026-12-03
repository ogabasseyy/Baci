import { Platform } from 'react-native';
import type { PaidEvent } from 'react-native-google-mobile-ads';
import { isQuizMobileAdsAvailable } from '@/components/quiz/is-quiz-mobile-ads-available';
import { getMobileAdUnitId } from '@/config/mobile-ad-placements';
import { trackEvent } from '@/services/analytics-core';
import { initializeQuizMobileAds } from '@/services/initialize-quiz-mobile-ads';
import { trackInterstitialPaidEvent } from './interstitial-paid-event';
import { isCurrentCustomerAgeVerified } from './is-current-customer-age-verified';
import { isQuizRewardedFlowActive } from './quiz-fullscreen-ownership';
import type { QuizStartInterstitialOptions } from './quiz-start-interstitial.types';

export type { QuizStartInterstitialOptions } from './quiz-start-interstitial.types';

/**
 * Pre-quiz interstitial shown when the waiting room opens. Capped to one
 * presentation per event and a 30-minute cross-event cooldown so lobby visits
 * never turn into an ad loop while multi-event daily players stay monetized.
 */
export const QUIZ_INTERSTITIAL_COOLDOWN_MS = 30 * 60 * 1_000;
let lastShownAtMs: number | null = null;
const shownEventIds = new Set<string>();
type QuizStartAttemptState = 'idle' | 'loading' | 'owned';
let attemptState: QuizStartAttemptState = 'idle';

// Longest a host's pre-present notice may hold the attempt.
const QUIZ_NOTICE_MAX_MS = 5_000;

function isCappedForRequest(eventId?: string): boolean {
  if (
    lastShownAtMs !== null &&
    Date.now() - lastShownAtMs < QUIZ_INTERSTITIAL_COOLDOWN_MS
  ) {
    return true;
  }
  return eventId ? shownEventIds.has(eventId) : lastShownAtMs !== null;
}

export function resetQuizStartInterstitialForTests(): void {
  lastShownAtMs = null;
  shownEventIds.clear();
  attemptState = 'idle';
}

export function wasQuizStartInterstitialShown(eventId?: string): boolean {
  return eventId ? shownEventIds.has(eventId) : lastShownAtMs !== null;
}

export async function maybeShowQuizStartInterstitial(
  options: QuizStartInterstitialOptions = {}
): Promise<'shown' | 'skipped'> {
  if (isCappedForRequest(options.eventId) || attemptState !== 'idle') {
    return 'skipped';
  }
  attemptState = 'loading';

  if (Platform.OS !== 'android' && Platform.OS !== 'ios') {
    attemptState = 'idle';
    return 'skipped';
  }

  let config: ReturnType<typeof getMobileAdUnitId>;
  try {
    config = getMobileAdUnitId('QUIZ_START_INTERSTITIAL');
  } catch {
    attemptState = 'idle';
    return 'skipped';
  }
  if (!config.enabled || config.format !== 'interstitial') {
    attemptState = 'idle';
    return 'skipped';
  }

  try {
    if (!isQuizMobileAdsAvailable()) {
      attemptState = 'idle';
      return 'skipped';
    }
    const { canRequestAds } = await initializeQuizMobileAds(undefined, {
      ageVerified: isCurrentCustomerAgeVerified(),
    });
    if (!canRequestAds) {
      attemptState = 'idle';
      return 'skipped';
    }
  } catch {
    attemptState = 'idle';
    return 'skipped';
  }

  let mobileAds: typeof import('react-native-google-mobile-ads') | null = null;
  try {
    mobileAds =
      require('react-native-google-mobile-ads') as typeof import('react-native-google-mobile-ads');
  } catch {
    attemptState = 'idle';
    return 'skipped';
  }
  if (!mobileAds) {
    attemptState = 'idle';
    return 'skipped';
  }

  if (isCappedForRequest(options.eventId)) {
    attemptState = 'idle';
    return 'skipped';
  }

  return new Promise<'shown' | 'skipped'>((resolve) => {
    let settled = false;
    let loadTimer: ReturnType<typeof setTimeout> | null = null;
    const cleanups: Array<() => void> = [];
    const unsubscribeAll = () => {
      for (const unsubscribe of cleanups) unsubscribe();
      cleanups.length = 0;
    };
    const abandon = () => {
      if (settled) return;
      settled = true;
      if (loadTimer !== null) {
        clearTimeout(loadTimer);
        loadTimer = null;
      }
      unsubscribeAll();
      attemptState = 'idle';
      resolve('skipped');
    };
    const finish = (outcome: 'shown' | 'skipped') => {
      if (settled) return;
      settled = true;
      if (loadTimer !== null) {
        clearTimeout(loadTimer);
        loadTimer = null;
      }
      attemptState = 'owned';
      if (outcome === 'shown') {
        lastShownAtMs = Date.now();
        if (options.eventId) shownEventIds.add(options.eventId);
        trackEvent('mobile_ad_impression', {
          format: 'interstitial',
          placement: 'QUIZ_START_INTERSTITIAL',
        });
      }
      resolve(outcome);
    };
    const failOwnedPresentation = () => {
      unsubscribeAll();
      finish('skipped');
      attemptState = 'idle';
    };

    try {
      const interstitial = mobileAds.InterstitialAd.createForAdRequest(
        config.unitId
      );
      loadTimer = setTimeout(() => {
        loadTimer = null;
        abandon();
      }, 30_000);
      cleanups.push(
        interstitial.addAdEventListener(mobileAds.AdEventType.LOADED, () => {
          if (settled) return;
          if (options.isCancelled?.() || isQuizRewardedFlowActive()) {
            abandon();
            return;
          }
          const present = () => {
            attemptState = 'owned';
            if (loadTimer !== null) {
              clearTimeout(loadTimer);
              loadTimer = null;
            }
            try {
              options.onPresenting?.();
              void interstitial
                .show()
                .then(() => finish('shown'), failOwnedPresentation);
            } catch {
              failOwnedPresentation();
            }
          };
          if (!options.beforePresent) {
            present();
            return;
          }
          if (loadTimer !== null) {
            clearTimeout(loadTimer);
          }
          loadTimer = setTimeout(() => {
            loadTimer = null;
            abandon();
          }, QUIZ_NOTICE_MAX_MS);
          const presentAfterNotice = () => {
            if (settled) return;
            if (options.isCancelled?.() || isQuizRewardedFlowActive()) {
              abandon();
              return;
            }
            present();
          };
          try {
            void options.beforePresent().then(presentAfterNotice, abandon);
          } catch {
            abandon();
          }
        })
      );
      cleanups.push(
        interstitial.addAdEventListener(mobileAds.AdEventType.ERROR, () =>
          abandon()
        )
      );
      cleanups.push(
        interstitial.addAdEventListener(mobileAds.AdEventType.PAID, (payload) =>
          trackInterstitialPaidEvent(
            'QUIZ_START_INTERSTITIAL',
            payload as unknown as PaidEvent
          )
        )
      );
      cleanups.push(
        interstitial.addAdEventListener(mobileAds.AdEventType.CLOSED, () => {
          const wasShown = options.eventId
            ? shownEventIds.has(options.eventId)
            : lastShownAtMs !== null;
          unsubscribeAll();
          options.onClosed?.();
          finish(wasShown ? 'shown' : 'skipped');
          attemptState = 'idle';
        })
      );
      interstitial.load();
    } catch {
      abandon();
    }
  });
}
