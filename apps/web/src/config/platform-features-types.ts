export type PlatformFeatureSurface = 'Web' | 'Mobile Admin' | 'Storefront';

export type PlatformFeatureIconKey =
  | 'sparkles'
  | 'handshake'
  | 'ticket'
  | 'credit-card'
  | 'smartphone'
  | 'bot'
  | 'gift'
  | 'shopping-cart'
  | 'message-circle'
  | 'star'
  | 'wallet'
  | 'coins'
  | 'send'
  | 'clock'
  | 'piggy-bank'
  | 'building'
  | 'zap'
  | 'palette'
  | 'layout'
  | 'file-spreadsheet'
  | 'search'
  | 'users'
  | 'scan-barcode'
  | 'package'
  | 'receipt'
  | 'file-text'
  | 'bar-chart'
  | 'truck'
  | 'store'
  | 'megaphone'
  | 'rss'
  | 'pen-tool'
  | 'globe'
  | 'arrow-up-right'
  | 'shield-check'
  | 'key-round';

export interface PlatformSpotlightFeature {
  id: string;
  icon: PlatformFeatureIconKey;
  iconClassName: string;
  title: string;
  description: string;
  badge?: string;
}

export interface PlatformFeatureItem {
  id: string;
  icon: PlatformFeatureIconKey;
  title: string;
  description: string;
  surfaces: readonly PlatformFeatureSurface[];
  /** Optional concise plan or provider eligibility qualifier (e.g. "Pro+", "Provider setup"). */
  availability?: string;
}

export interface PlatformFeatureCategory {
  id: string;
  label: string;
  shortLabel: string;
  tagline: string;
  items: readonly PlatformFeatureItem[];
}

export interface PlatformRoadmapFeature {
  id: string;
  icon: PlatformFeatureIconKey;
  title: string;
  status: 'In Development' | 'In Planning';
  description: string;
}

export const PLATFORM_AVAILABILITY_NOTE =
  'Availability depends on your plan, country, app platform, permissions, and provider configuration.';
