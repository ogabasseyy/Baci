import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { TikTokBusinessPlugin } from '@baci/tiktok-business';
import type { ExpoConfig } from 'expo/config';
import { createExpoPlugins } from './expo-plugins';

describe('createExpoPlugins', () => {
  it('compiles the patched iOS renderer instead of shipping the unpatched prebuilt core', () => {
    const plugins = createExpoPlugins({
      facebookSdkPlugin: null,
      sentryPlugin: null,
      tiktokBusinessPlugin: null,
    });
    expect(plugins).toContainEqual([
      'expo-build-properties',
      expect.objectContaining({
        ios: expect.objectContaining({ buildReactNativeFromSource: true }),
      }),
    ]);
  });
  it('registers the SDK 58 UIKit scene delegate in the native app', () => {
    const plist = readFileSync(
      resolve(__dirname, '../ios/Ogabassey/Info.plist'),
      'utf8'
    );
    expect(plist).toContain('<key>UIApplicationSceneManifest</key>');
    expect(plist).toContain('<key>UISceneDelegateClassName</key>');
    expect(plist).toContain('$(PRODUCT_MODULE_NAME).SceneDelegate');
    const project = readFileSync(
      resolve(__dirname, '../ios/Ogabassey.xcodeproj/project.pbxproj'),
      'utf8'
    );
    expect(project).toContain('SceneDelegate.swift in Sources');
  });

  it('builds iOS Expo consumers from source to prevent the build575 JSI ABI mismatch', () => {
    const plugins = createExpoPlugins({
      facebookSdkPlugin: null,
      sentryPlugin: null,
      tiktokBusinessPlugin: null,
    });
    const buildProperties = plugins.find(
      (plugin) => Array.isArray(plugin) && plugin[0] === 'expo-build-properties'
    );

    expect(buildProperties).toEqual([
      'expo-build-properties',
      expect.objectContaining({
        ios: expect.objectContaining({ usePrecompiledModules: false }),
      }),
    ]);
  });

  it('leaves Android source-build wiring to the idempotent includeBuild plugin', () => {
    const plugins = createExpoPlugins({
      facebookSdkPlugin: null,
      sentryPlugin: null,
      tiktokBusinessPlugin: null,
    });
    const buildPropertiesPlugin = plugins.find(
      (plugin): plugin is [string, Record<string, unknown>] =>
        Array.isArray(plugin) &&
        plugin[0] === 'expo-build-properties' &&
        typeof plugin[1] === 'object' &&
        plugin[1] !== null &&
        !Array.isArray(plugin[1])
    );
    const androidValue = buildPropertiesPlugin?.[1]?.android;
    const android =
      typeof androidValue === 'object' &&
      androidValue !== null &&
      !Array.isArray(androidValue)
        ? (androidValue as Record<string, unknown>)
        : undefined;

    expect(android).toBeDefined();
    expect(android).not.toHaveProperty('buildReactNativeFromSource');
    expect(plugins).toContain('./config/withReactNativeFromSource.js');
  });

  it('configures minification, resource shrinking, and class repackaging for Android release builds', () => {
    const plugins = createExpoPlugins({
      facebookSdkPlugin: null,
      sentryPlugin: null,
      tiktokBusinessPlugin: null,
    });
    const buildPropertiesPlugin = plugins.find(
      (plugin): plugin is [string, Record<string, unknown>] =>
        Array.isArray(plugin) && plugin[0] === 'expo-build-properties'
    );

    expect(buildPropertiesPlugin?.[1]).toMatchObject({
      android: {
        enableMinifyInReleaseBuilds: true,
        enableShrinkResourcesInReleaseBuilds: true,
        useLegacyPackaging: true,
        extraProguardRules: expect.stringContaining('-repackageclasses'),
      },
    });
    expect(buildPropertiesPlugin?.[1]).toMatchObject({
      android: {
        extraProguardRules: expect.stringContaining(
          '-keep class com.google.android.gms.internal.consent_sdk.** { *; }'
        ),
      },
    });
    expect(buildPropertiesPlugin?.[1]).toMatchObject({
      android: {
        extraProguardRules: expect.stringContaining(
          '-keep class com.google.ads.mediation.** { *; }'
        ),
      },
    });
    expect(plugins).toContain('./config/withGoogleMobileAdsMediation.js');
    expect(buildPropertiesPlugin?.[1]).toMatchObject({
      android: {
        extraProguardRules: expect.stringContaining(
          '-keep class com.margelo.nitro.splashmotion.** { *; }'
        ),
      },
    });
    expect(buildPropertiesPlugin?.[1]).toMatchObject({
      android: {
        extraProguardRules: expect.stringContaining(
          '-keep class * extends com.margelo.nitro.core.HybridObject { public <init>(...); }'
        ),
      },
    });
    const androidProguard = readFileSync(
      resolve(__dirname, '../android/app/proguard-rules.pro'),
      'utf8'
    );
    expect(androidProguard).toContain(
      '-keep class com.google.ads.mediation.** { *; }'
    );
    expect(androidProguard).toContain(
      '-keep class com.margelo.nitro.splashmotion.** { *; }'
    );
    expect(androidProguard).toContain(
      '-keep class * extends com.margelo.nitro.core.HybridObject { public <init>(...); }'
    );
    expect(plugins).toContainEqual([
      'expo-audio',
      { enableBackgroundPlayback: false },
    ]);
  });

  it('includes supplied conditional plugins and omits them when unconfigured', () => {
    const facebookSdkPlugin: NonNullable<ExpoConfig['plugins']>[number] = [
      'react-native-fbsdk-next',
      { appID: '123456789' },
    ];
    const tiktokBusinessPlugin: TikTokBusinessPlugin = [
      '@baci/tiktok-business/plugin',
      {
        ios: {
          appId: '6472735367',
          appSecret: 'secret',
          autoInitialize: false,
          tiktokAppId: '7644050881196883975',
        },
      },
    ];
    const sentryPlugin: NonNullable<ExpoConfig['plugins']>[number] = [
      '@sentry/react-native/expo',
      { useNativeInit: true },
    ];

    const configuredPlugins = createExpoPlugins({
      facebookSdkPlugin,
      sentryPlugin,
      tiktokBusinessPlugin,
    });

    expect(configuredPlugins).toEqual(
      expect.arrayContaining([
        facebookSdkPlugin,
        sentryPlugin,
        tiktokBusinessPlugin,
      ])
    );

    const unconfiguredPlugins = createExpoPlugins({
      facebookSdkPlugin: null,
      sentryPlugin: null,
      tiktokBusinessPlugin: null,
    });
    expect(unconfiguredPlugins).not.toContain(null);
    expect(
      unconfiguredPlugins.some(
        (plugin) =>
          Array.isArray(plugin) && plugin[0] === 'react-native-fbsdk-next'
      )
    ).toBe(false);
    expect(
      unconfiguredPlugins.some(
        (plugin) =>
          Array.isArray(plugin) && plugin[0] === '@sentry/react-native/expo'
      )
    ).toBe(false);
    expect(
      unconfiguredPlugins.some(
        (plugin) =>
          Array.isArray(plugin) && plugin[0] === '@baci/tiktok-business/plugin'
      )
    ).toBe(false);
  });

  it('configures PostHog Android native symbols to skip existing chunk conflicts', () => {
    const plugins = createExpoPlugins({
      facebookSdkPlugin: null,
      sentryPlugin: null,
      tiktokBusinessPlugin: null,
    });

    expect(plugins).toContainEqual([
      'posthog-react-native/expo',
      {
        skipOnConflict: true,
        uploadNativeSymbols: true,
      },
    ]);

    const appBuildGradle = readFileSync(
      resolve(__dirname, '../android/app/build.gradle'),
      'utf8'
    );
    expect(appBuildGradle).toMatch(
      /posthog\s*\{[\s\S]*uploadNativeSymbols\s*=\s*true[\s\S]*skipOnConflict\s*=\s*true[\s\S]*\}/
    );
  });
});
