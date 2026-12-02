import type { ConfigPlugin } from '@expo/config-plugins';

export interface IosMediationPod {
  name: string;
  version: string;
}

export const PANGLE_MAVEN_REPO_URL: string;
export const PANGLE_KEEP_XML: string;
export const IOS_GOOGLE_MOBILE_ADS_SDK_VERSION: string;
export const ANDROID_MEDIATION_DEPENDENCIES: readonly string[];
export const IOS_MEDIATION_PODS: readonly IosMediationPod[];

export function configureProjectBuildGradle(contents: string): string;
export function configureAppBuildGradle(contents: string): string;
export function configureMainApplication(contents: string): string;
export function configurePodfile(contents: string): string;
export function configureAppDelegate(contents: string): string;

declare const withGoogleMobileAdsMediation: ConfigPlugin<void>;
export default withGoogleMobileAdsMediation;
