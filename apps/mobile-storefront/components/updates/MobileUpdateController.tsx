import * as Application from 'expo-application';
import { usePathname } from 'expo-router';
import * as Updates from 'expo-updates';
import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { AppState, Linking, Platform } from 'react-native';
import { EXPO_PUBLIC_API_URL } from '@/env';
import { createLogger } from '@/lib/logger';
import { MobileUpdateModal } from './MobileUpdateModal';
import {
  type MobileUpdatePrompt,
  resolveMobileUpdatePrompt,
} from './mobile-update-check';
import {
  requestMobileUpdateCheck,
  subscribeToMobileUpdateChecks,
} from './mobile-update-events';
import { shouldDeferMobileUpdatePrompt } from './mobile-update-route-safety';

const log = createLogger('MobileUpdateController');
const SOFT_DISMISS_COOLDOWN_MS = 12 * 60 * 60 * 1000;

function getSupportedPlatform() {
  return Platform.OS === 'android' || Platform.OS === 'ios'
    ? Platform.OS
    : 'unsupported';
}

function canUseOtaUpdates() {
  return !__DEV__ && Boolean(Updates.isEnabled && Updates.runtimeVersion);
}

function isDismissedWithinCooldown(
  prompt: MobileUpdatePrompt,
  dismissedAtRef: {
    current: Partial<Record<MobileUpdatePrompt['kind'], number>>;
  }
) {
  if (prompt.kind === 'native-required') return false;
  if (prompt.kind === 'ota-available' && prompt.isRollBackToEmbedded) {
    return false;
  }
  const dismissedAt = dismissedAtRef.current[prompt.kind];
  if (dismissedAt === undefined) return false;
  return Date.now() - dismissedAt < SOFT_DISMISS_COOLDOWN_MS;
}

// Hoisted: try/finally in a component body blocks React Compiler.
async function runMobileUpdateCheck(params: {
  dismissedAtRef: {
    current: Partial<Record<MobileUpdatePrompt['kind'], number>>;
  };
  hasDeferredCheckRef: { current: boolean };
  hasPrompt: boolean;
  inFlightRef: { current: boolean };
  latestPathnameRef: { current: string | null | undefined };
  pathname: string;
  pendingReloadRef: { current: boolean };
  setPrompt: (prompt: MobileUpdatePrompt) => void;
}) {
  if (params.pendingReloadRef.current) {
    if (!shouldDeferMobileUpdatePrompt(params.latestPathnameRef.current)) {
      params.pendingReloadRef.current = false;
      void Updates.reloadAsync().catch((error) => {
        params.pendingReloadRef.current = true;
        log.warn('Deferred OTA reload failed', error);
      });
    }
    return;
  }

  if (params.inFlightRef.current || params.hasPrompt) {
    return;
  }
  params.inFlightRef.current = true;

  try {
    const result = await resolveMobileUpdatePrompt({
      apiBaseUrl: EXPO_PUBLIC_API_URL,
      buildNumber: Application.nativeBuildVersion,
      channel: Updates.channel,
      checkForUpdateAsync: Updates.checkForUpdateAsync,
      isOtaEnabled: canUseOtaUpdates(),
      nativeVersion: Application.nativeApplicationVersion,
      onRejectedStoreUrl: (kind, storeUrl) => {
        log.warn('Rejected invalid store URL in mobile release policy', {
          kind,
          hasStoreUrl: Boolean(storeUrl?.trim()),
        });
      },
      pathname: params.pathname,
      platform: getSupportedPlatform(),
      runtimeVersion: Updates.runtimeVersion,
    });

    switch (result.kind) {
      case 'deferred':
        params.hasDeferredCheckRef.current = true;
        return;
      case 'none':
        return;
      default:
        if (shouldDeferMobileUpdatePrompt(params.latestPathnameRef.current)) {
          params.hasDeferredCheckRef.current = true;
          return;
        }

        if (result.kind === 'native-required' && !result.storeUrl) {
          log.warn('Required native update omitted store URL; failing open');
          return;
        }

        if (isDismissedWithinCooldown(result, params.dismissedAtRef)) {
          return;
        }

        params.setPrompt(result);
    }
  } catch (error) {
    log.warn('Mobile update check failed', error);
  } finally {
    params.inFlightRef.current = false;
  }
}

// Hoisted: try/finally in a component body blocks React Compiler.
async function applyMobileUpdateAction(params: {
  dismissedAtRef: {
    current: Partial<Record<MobileUpdatePrompt['kind'], number>>;
  };
  isApplyingRef: { current: boolean };
  latestPathnameRef: { current: string | null | undefined };
  pendingReloadRef: { current: boolean };
  prompt: MobileUpdatePrompt;
  setIsApplying: (applying: boolean) => void;
  setPrompt: (prompt: MobileUpdatePrompt | null) => void;
}) {
  if (params.isApplyingRef.current) return;
  params.isApplyingRef.current = true;
  params.setIsApplying(true);

  try {
    if (params.prompt.kind === 'ota-available') {
      const fetchResult = (await Updates.fetchUpdateAsync()) as
        | { isNew?: boolean; isRollBackToEmbedded?: boolean }
        | undefined;
      if (
        fetchResult &&
        fetchResult.isNew === false &&
        !fetchResult.isRollBackToEmbedded
      ) {
        params.setPrompt(null);
        return;
      }

      if (shouldDeferMobileUpdatePrompt(params.latestPathnameRef.current)) {
        params.pendingReloadRef.current = true;
        params.setPrompt(null);
        return;
      }

      await Updates.reloadAsync();
      return;
    }

    if (params.prompt.storeUrl) {
      await Linking.openURL(params.prompt.storeUrl);
    }

    if (params.prompt.kind === 'native-recommended') {
      params.dismissedAtRef.current['native-recommended'] = Date.now();
      params.setPrompt(null);
    }
  } catch (error) {
    log.warn('Mobile update action failed', error);
    if (params.prompt.kind !== 'native-required') {
      params.setPrompt(null);
    }
  } finally {
    params.isApplyingRef.current = false;
    params.setIsApplying(false);
  }
}

export function MobileUpdateController() {
  const pathname = usePathname();
  const [prompt, setPrompt] = useState<MobileUpdatePrompt | null>(null);
  const [isApplying, setIsApplying] = useState(false);
  const inFlightRef = useRef(false);
  const isApplyingRef = useRef(false);
  const hasDeferredCheckRef = useRef(false);
  const pendingReloadRef = useRef(false);
  const dismissedAtRef = useRef<
    Partial<Record<MobileUpdatePrompt['kind'], number>>
  >({});
  const latestPathnameRef = useRef<string | null | undefined>(pathname);
  latestPathnameRef.current = pathname;

  const runCheck = useEffectEvent(() =>
    runMobileUpdateCheck({
      dismissedAtRef,
      hasDeferredCheckRef,
      hasPrompt: prompt !== null,
      inFlightRef,
      latestPathnameRef,
      pathname,
      pendingReloadRef,
      setPrompt,
    })
  );

  useEffect(() => {
    void runCheck();
  }, []);

  useEffect(() => {
    const unsubscribe = subscribeToMobileUpdateChecks(() => {
      void runCheck();
    });
    return unsubscribe;
  }, []);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        requestMobileUpdateCheck('foreground');
      }
    });
    return () => subscription.remove();
  }, []);

  useEffect(() => {
    if (shouldDeferMobileUpdatePrompt(pathname)) {
      hasDeferredCheckRef.current = true;
      if (prompt !== null) {
        setPrompt(null);
      }
      return;
    }

    if (pendingReloadRef.current) {
      pendingReloadRef.current = false;
      void Updates.reloadAsync().catch((error) => {
        pendingReloadRef.current = true;
        log.warn('Deferred OTA reload failed', error);
      });
      return;
    }

    if (hasDeferredCheckRef.current) {
      hasDeferredCheckRef.current = false;
      void runCheck();
    }
  }, [pathname, prompt]);

  const handleAccept = async () => {
    if (!prompt) return;
    await applyMobileUpdateAction({
      dismissedAtRef,
      isApplyingRef,
      latestPathnameRef,
      pendingReloadRef,
      prompt,
      setIsApplying,
      setPrompt,
    });
  };

  const handleDismiss = () => {
    if (!prompt || isApplyingRef.current) return;
    if (prompt.kind !== 'native-required') {
      if (!(prompt.kind === 'ota-available' && prompt.isRollBackToEmbedded)) {
        dismissedAtRef.current[prompt.kind] = Date.now();
      }
      setPrompt(null);
    }
  };

  return (
    <MobileUpdateModal
      isApplying={isApplying}
      visible={prompt !== null}
      prompt={prompt}
      onAccept={handleAccept}
      onDismiss={handleDismiss}
    />
  );
}
