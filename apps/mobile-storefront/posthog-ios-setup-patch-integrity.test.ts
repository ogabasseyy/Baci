import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, expect, it } from '@jest/globals';

// Patch-integrity guard for Sentry BACI-MOBILE-STOREFRONT-5Y:
// On iOS, React Native TurboModule invokes PosthogReactNativePlugin.setup() on
// a background serial queue. Inside PostHogSDK.shared.setup(config), PostHog
// holds setupLock (NSRecursiveLock) across PostHogAppLifeCycleIntegration's
// recordAppVersion -> NotificationCenter post (which can block on
// OperationQueue.main via -[NSOperation waitUntilFinished]), while
// PostHogRemoteConfig.notifyFeatureFlags runs on the Main Thread and tries to
// acquire setupLock via PostHogSDK.remoteConfig.getter -> AB-BA deadlock and
// fatal 2s watchdog App Hang on cold start.
//
// The pnpm patch on @posthog/react-native-plugin@2.13.3 dispatches
// PostHogSDK.shared.setup(config) (plus config-coupled identify/reset) onto
// DispatchQueue.main.async so setupLock is always acquired on the main thread
// and notifyFeatureFlags queues after setup releases the lock.

const pluginPackageJsonPath = require.resolve(
  '@posthog/react-native-plugin/package.json'
);
const pluginRoot = dirname(pluginPackageJsonPath);
const pluginSwiftPath = join(pluginRoot, 'ios/PosthogReactNativePlugin.swift');

describe('bugfix: @posthog/react-native-plugin iOS setup main-queue deadlock (BACI-MOBILE-STOREFRONT-5Y)', () => {
  it('keeps the pnpm patch registered in pnpm-workspace.yaml and pnpm-lock.yaml', () => {
    const patchPath = join(
      __dirname,
      '../../patches/@posthog__react-native-plugin@2.13.3.patch'
    );
    const workspaceConfig = readFileSync(
      join(__dirname, '../../pnpm-workspace.yaml'),
      'utf8'
    );
    const lockfile = readFileSync(
      join(__dirname, '../../pnpm-lock.yaml'),
      'utf8'
    );

    expect(existsSync(patchPath)).toBe(true);
    expect(workspaceConfig).toContain(
      "'@posthog/react-native-plugin@2.13.3': patches/@posthog__react-native-plugin@2.13.3.patch"
    );
    expect(lockfile).toMatch(
      /'@posthog\/react-native-plugin@2\.13\.3':\s+[a-f0-9]{64}/
    );
    expect(lockfile).toMatch(/2\.13\.3\(patch_hash=[a-f0-9]{64}\)/);
  });

  it('dispatches PostHogSDK.shared.setup, identify, and reset onto DispatchQueue.main.async', () => {
    expect(existsSync(pluginSwiftPath)).toBe(true);
    const source = readFileSync(pluginSwiftPath, 'utf8');

    expect(source).toContain('BACI-MOBILE-STOREFRONT-5Y');
    expect(source).toMatch(
      /DispatchQueue\.main\.async\s*\{\s*\[weak self\]\s*in[\s\S]*?defer\s*\{\s*setupWindow\.settled\(\)\s*\}[\s\S]*?PostHogSDK\.shared\.setup\(config\)/
    );
    expect(source).toMatch(
      /func identify\([\s\S]*?resolve:\s*@escaping\s+RCTPromiseResolveBlock[\s\S]*?DispatchQueue\.main\.async/
    );
    expect(source).toMatch(
      /func reset\([\s\S]*?resolve:\s*@escaping\s+RCTPromiseResolveBlock[\s\S]*?DispatchQueue\.main\.async/
    );
  });
});
