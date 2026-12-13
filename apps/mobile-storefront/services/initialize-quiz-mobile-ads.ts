import { createLogger } from '@/lib/logger';

interface QuizMobileAdsInitializationResult {
  canRequestAds: boolean;
}

export interface QuizMobileAdsInitializationOptions {
  /** Only a locally validated adult DOB may opt out of under-age treatment. */
  ageVerified?: boolean;
}

const log = createLogger('QuizMobileAds');
let consentPromise: Promise<void> | null = null;
let nativeInitializationPromise: Promise<void> | null = null;
let initializationQueue: Promise<void> = Promise.resolve();
let configuredUnderAgeOfConsent: boolean | null = null;

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw new Error('Quiz ad preparation was cancelled.');
}

async function syncMediationPrivacyAfterAdsInit(): Promise<void> {
  try {
    const { NativeModules } =
      require('react-native') as typeof import('react-native');
    const bridge = NativeModules?.BaciAdMobMediationPrivacy as
      | { syncAfterAdsInitialize?: () => Promise<unknown> }
      | undefined;
    if (typeof bridge?.syncAfterAdsInitialize === 'function') {
      await bridge.syncAfterAdsInitialize();
    }
  } catch (error) {
    log.warn('Mediation post-init privacy sync failed.', error);
  }
}

function initialize(
  signal?: AbortSignal,
  options: QuizMobileAdsInitializationOptions = {}
): Promise<QuizMobileAdsInitializationResult> {
  const operation = initializationQueue
    .catch(() => undefined)
    .then(async () => {
      throwIfAborted(signal);
      const {
        default: mobileAds,
        AdsConsent,
        MaxAdContentRating,
      } = require('react-native-google-mobile-ads') as typeof import('react-native-google-mobile-ads');

      await prepareQuizMobileAdsConsent(AdsConsent);
      throwIfAborted(signal);
      const { canRequestAds } = await AdsConsent.getConsentInfo();
      throwIfAborted(signal);
      if (!canRequestAds) return { canRequestAds: false };

      const ads = mobileAds();
      const underAgeOfConsent = options.ageVerified !== true;
      const maxAdContentRating = underAgeOfConsent
        ? MaxAdContentRating.T
        : (MaxAdContentRating.MA ?? MaxAdContentRating.T);
      if (configuredUnderAgeOfConsent !== underAgeOfConsent) {
        await ads.setRequestConfiguration({
          maxAdContentRating,
          tagForChildDirectedTreatment: false,
          // Unknown or under-age shoppers stay in the protective configuration;
          // verified 18+ adults unlock Mature Audience & personalized bidding.
          tagForUnderAgeOfConsent: underAgeOfConsent,
          testDeviceIdentifiers: __DEV__ ? ['EMULATOR'] : [],
        });
        configuredUnderAgeOfConsent = underAgeOfConsent;
      }
      throwIfAborted(signal);
      if (!nativeInitializationPromise) {
        nativeInitializationPromise = ads
          .initialize()
          .then(async () => {
            if (typeof ads.setAppMuted === 'function') {
              await ads.setAppMuted(true);
            } else if (typeof ads.setAppVolume === 'function') {
              await ads.setAppVolume(0);
            }
            await syncMediationPrivacyAfterAdsInit();
          })
          .catch((error) => {
            nativeInitializationPromise = null;
            throw error;
          });
      }
      await nativeInitializationPromise;

      return { canRequestAds: true };
    });
  initializationQueue = operation.then(
    () => undefined,
    () => undefined
  );
  return operation;
}

type QuizMobileAdsConsent = {
  requestInfoUpdate: () => Promise<unknown>;
  loadAndShowConsentFormIfRequired: () => Promise<unknown>;
};

/**
 * Where the shared consent request is. `updating` is a network call with
 * nothing on screen; `form` means Google's message may be showing and a
 * person may be reading it.
 */
export type QuizMobileAdsConsentStage =
  | 'idle'
  | 'updating'
  | 'form'
  | 'done'
  | 'failed';

let consentStage: QuizMobileAdsConsentStage = 'idle';

export function getQuizMobileAdsConsentStage(): QuizMobileAdsConsentStage {
  return consentStage;
}

export function prepareQuizMobileAdsConsent(
  consent?: QuizMobileAdsConsent
): Promise<void> {
  if (!consentPromise) {
    consentPromise = Promise.resolve()
      .then(async () => {
        const adsConsent =
          consent ??
          (
            require('react-native-google-mobile-ads') as typeof import('react-native-google-mobile-ads')
          ).AdsConsent;
        try {
          // The library's gatherConsent() is exactly these two calls; they
          // are split so callers can tell a stalled network update from a
          // form a person is still reading.
          consentStage = 'updating';
          await adsConsent.requestInfoUpdate();
          consentStage = 'form';
          await adsConsent.loadAndShowConsentFormIfRequired();
          consentStage = 'done';
        } catch {
          // 'failed' still resolves the promise (the previous consent state
          // is used) but lets callers tell it apart from a completed refresh.
          consentStage = 'failed';
          log.warn(
            'Consent refresh unavailable; checking the previous consent state.'
          );
        }
      })
      .catch((error) => {
        consentPromise = null;
        consentStage = 'idle';
        throw error;
      });
  }
  return consentPromise;
}

export function initializeQuizMobileAds(
  signal?: AbortSignal,
  options?: QuizMobileAdsInitializationOptions
): Promise<QuizMobileAdsInitializationResult> {
  if (signal?.aborted) {
    return Promise.reject(new Error('Quiz ad preparation was cancelled.'));
  }
  return initialize(signal, options);
}
