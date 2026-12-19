import type { SupabaseClient } from '@supabase/supabase-js';
import type { JumiaCredentialServiceClient } from '@/lib/supabase/service';
import type { JumiaEnvironment } from './helpers';
import type { JumiaRetainedTransportPorts } from './jumia-retained-transport';

export type RetainedTransportConfig = {
  /** Trusted deployment/caller environment, supplied independently of the ports. */
  environment: JumiaEnvironment;
  /** Source-only opt-in for a trusted caller with an already-bound connection. */
  retainedTransport: JumiaRetainedTransportPorts;
};

export type OrderSend = (url: string, init: RequestInit) => Promise<Response>;
export type IntegrationOptions = {
  credentialClient?: JumiaCredentialServiceClient;
  vpsOrderSend?: OrderSend;
} & ({ retainedTransport?: undefined } | RetainedTransportConfig);

export type JumiaClientOptions = {
  integrationId: string;
  merchantId: string;
  shopId: string;
  countryCode?: string | null;
  marketplaceKey: string;
  accessToken: string | null;
  refreshToken: string;
  clientId?: string;
  authorizationId?: string;
  authorizationRotationVersion?: number;
  tokenExpiresAt: Date | null;
  refreshTokenExpiresAt?: Date | null;
  supabase?: SupabaseClient;
  credentialClient?: JumiaCredentialServiceClient;
} & (
  | { environment?: JumiaEnvironment; retainedTransport?: undefined }
  | RetainedTransportConfig
);
