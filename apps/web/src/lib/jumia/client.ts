import type { SupabaseClient } from '@supabase/supabase-js';
import type { z } from 'zod';
import { getJumiaClientId } from '@/env';
import {
  getJumiaBaseUrl,
  getJumiaEnvironment,
  JumiaApiError,
  type JumiaEnvironment,
  TOKEN_REFRESH_BUFFER_MS,
} from '@/lib/jumia/helpers';
import {
  loadJumiaIntegrationConfig,
  loadSingleJumiaMerchantIntegrationConfig,
} from '@/lib/jumia/jumia-client-config';
import { refreshJumiaClientAccessToken } from '@/lib/jumia/jumia-client-token-persistence';
import { waitForJumiaRequestSlot } from '@/lib/jumia/jumia-rate-limiter';
import {
  getJumiaRetainedDestinationShops,
  type RetainedDestinationShopsOptions,
} from '@/lib/jumia/jumia-retained-destination-shops';
import {
  createJumiaRetainedTransport,
  type JumiaRetainedRequestMethod,
  JumiaRetainedTransportError,
} from '@/lib/jumia/jumia-retained-transport';
import type { JumiaCredentialServiceClient } from '@/lib/supabase/service';
import type { JumiaShop } from '@/schemas/jumia';
import { JumiaShopsResponseSchema } from '@/schemas/jumia';
import {
  createRetainedJumiaWebTransport,
  type RetainedJumiaWebOptions,
} from './create-retained-jumia-web-transport';

import type {
  JumiaClientOptions,
  RetainedTransportConfig,
} from './jumia-client-options';
import { requestLegacyJumiaJson } from './request-legacy-jumia-json';

export { JumiaApiError, jumiaErrorResponse } from '@/lib/jumia/helpers';

function closed(reason: 'binding' | 'credential') {
  return new JumiaRetainedTransportError({ phase: 'not-sent', reason });
}

export class JumiaClient {
  readonly integrationId: string;
  readonly merchantId: string;
  readonly shopId: string;
  readonly countryCode: string | null;
  readonly marketplaceKey: string;
  private accessToken: string | null;
  private tokenExpiresAt: Date | null;
  private refreshTokenExpiresAt: Date | null;
  private refreshToken: string;
  private clientId: string;
  private authorizationId: string | undefined;
  private authorizationRotationVersion: number | undefined;
  private environment: JumiaEnvironment;
  private supabase: SupabaseClient | null;
  private credentialClient: JumiaCredentialServiceClient | null;
  private webRetained = false;
  private vpsOrderSend?: (url: string, init: RequestInit) => Promise<Response>;
  private retainedTransport:
    | ReturnType<typeof createJumiaRetainedTransport>
    | undefined;

  constructor(config: JumiaClientOptions) {
    if (
      config.retainedTransport &&
      config.environment !== 'production' &&
      config.environment !== 'staging'
    ) {
      throw closed('binding');
    }
    this.integrationId = config.integrationId;
    this.merchantId = config.merchantId;
    this.shopId = config.shopId;
    this.countryCode = config.countryCode ?? null;
    this.marketplaceKey = config.marketplaceKey;
    this.accessToken = config.accessToken;
    this.refreshToken = config.refreshToken;
    this.clientId = config.clientId ?? getJumiaClientId() ?? '';
    if (!this.clientId) {
      throw new JumiaApiError(500, 'Jumia client ID is not configured');
    }
    this.authorizationId = config.authorizationId;
    this.authorizationRotationVersion = config.authorizationRotationVersion;
    this.tokenExpiresAt = config.tokenExpiresAt;
    this.refreshTokenExpiresAt = config.refreshTokenExpiresAt ?? null;
    this.environment = config.environment ?? getJumiaEnvironment();
    this.supabase = config.supabase ?? null;
    this.credentialClient = config.credentialClient ?? null;
    if (config.retainedTransport) {
      this.retainedTransport = createJumiaRetainedTransport(
        this.connectionScope(),
        config.retainedTransport
      );
    }
  }

  static async forIntegration(
    supabase: SupabaseClient,
    merchantId: string,
    integrationId: string,
    options?: {
      credentialClient?: JumiaCredentialServiceClient;
      vpsOrderSend?: (url: string, init: RequestInit) => Promise<Response>;
    } & ({ retainedTransport?: undefined } | RetainedTransportConfig)
  ): Promise<JumiaClient> {
    const config = await loadJumiaIntegrationConfig(
      supabase,
      merchantId,
      integrationId,
      options
    );
    if (!options?.retainedTransport) {
      const client = new JumiaClient(config);
      client.vpsOrderSend = options?.vpsOrderSend;
      return client;
    }

    return new JumiaClient({
      ...config,
      environment: options.environment,
      retainedTransport: options.retainedTransport,
    });
  }

  static async forMerchant(
    supabase: SupabaseClient,
    merchantId: string
  ): Promise<JumiaClient> {
    return new JumiaClient(
      await loadSingleJumiaMerchantIntegrationConfig(supabase, merchantId)
    );
  }

  get apiBase(): string {
    return getJumiaBaseUrl(this.environment);
  }

  bindRetainedWebTransport(options: RetainedJumiaWebOptions): void {
    // Even an unsuccessful opt-in must not leave this request's legacy
    // transport usable by a caller retaining the client after a caught error.
    const alreadyBound = !!this.retainedTransport;
    this.webRetained = true;
    const denied = closed('binding');
    this.retainedTransport = () => Promise.reject(denied);
    if (alreadyBound) throw denied;
    this.retainedTransport = createRetainedJumiaWebTransport(
      this.connectionScope(),
      this.tokenExpiresAt?.getTime(),
      options
    );
  }

  private connectionScope() {
    return {
      integrationId: this.integrationId,
      merchantId: this.merchantId,
      shopId: this.shopId,
      marketplaceKey: this.marketplaceKey,
      countryCode: this.countryCode,
      environment: this.environment,
      authorizationId: this.authorizationId,
    };
  }

  private needsRefresh(): boolean {
    if (!this.accessToken || !this.tokenExpiresAt) return true;
    return (
      Date.now() >= this.tokenExpiresAt.getTime() - TOKEN_REFRESH_BUFFER_MS
    );
  }

  async refreshAccessToken(): Promise<void> {
    if (this.retainedTransport) {
      // Do not join the legacy refresh flight or replay an ambiguous refresh.
      // Metered refresh requires a separately reviewed durable refresh fence.
      throw closed('credential');
    }
    const updates = await refreshJumiaClientAccessToken(
      {
        integrationId: this.integrationId,
        merchantId: this.merchantId,
        accessToken: this.accessToken,
        refreshToken: this.refreshToken,
        clientId: this.clientId,
        authorizationId: this.authorizationId,
        authorizationRotationVersion: this.authorizationRotationVersion,
        tokenExpiresAt: this.tokenExpiresAt,
        refreshTokenExpiresAt: this.refreshTokenExpiresAt,
        supabase: this.supabase,
        credentialClient: this.credentialClient,
        apiBase: this.apiBase,
      },
      (url, init) => this.fetchWithThrottle(url, init)
    );

    if (updates.accessToken !== undefined) {
      this.accessToken = updates.accessToken;
    }
    if (updates.refreshToken !== undefined) {
      this.refreshToken = updates.refreshToken;
    }
    if (updates.tokenExpiresAt !== undefined) {
      this.tokenExpiresAt = updates.tokenExpiresAt;
    }
    if (updates.refreshTokenExpiresAt !== undefined) {
      this.refreshTokenExpiresAt = updates.refreshTokenExpiresAt ?? null;
    }
    if (updates.clientId !== undefined) {
      this.clientId = updates.clientId;
    }
    if (updates.authorizationRotationVersion !== undefined) {
      this.authorizationRotationVersion = updates.authorizationRotationVersion;
    }
  }

  async getValidToken(): Promise<string> {
    if (this.webRetained) {
      if (
        !this.accessToken ||
        !(this.tokenExpiresAt && this.tokenExpiresAt.getTime() > Date.now())
      )
        throw closed('credential');
      return this.accessToken;
    }
    if (
      this.retainedTransport &&
      !Number.isFinite(this.tokenExpiresAt?.getTime())
    ) {
      throw closed('credential');
    }
    if (this.needsRefresh()) await this.refreshAccessToken();
    if (!this.accessToken) {
      throw new JumiaApiError(401, 'No access token available');
    }
    return this.accessToken;
  }

  private async fetchWithThrottle(
    url: string,
    init: RequestInit
  ): Promise<Response> {
    await waitForJumiaRequestSlot(this.merchantId);
    if (this.vpsOrderSend) return this.vpsOrderSend(url, init);
    return fetch(url, init);
  }

  async request(
    method: JumiaRetainedRequestMethod,
    path: string,
    schema?: undefined,
    body?: unknown
  ): Promise<unknown>;
  async request<TSchema extends z.ZodType>(
    method: JumiaRetainedRequestMethod,
    path: string,
    schema: TSchema,
    body?: unknown
  ): Promise<z.infer<TSchema>>;
  async request<TSchema extends z.ZodType>(
    method: JumiaRetainedRequestMethod,
    path: string,
    schema?: TSchema,
    body?: unknown
  ): Promise<unknown> {
    const token = await this.getValidToken();
    if (this.retainedTransport) {
      return this.retainedTransport(method, path, token, schema, body);
    }
    return requestLegacyJumiaJson(
      `${this.apiBase}${path}`,
      method,
      token,
      schema,
      body,
      (url, init) => this.fetchWithThrottle(url, init),
      async () => {
        await this.refreshAccessToken();
        return this.accessToken;
      }
    );
  }

  async getShops(): Promise<JumiaShop[]> {
    const response = await this.request(
      'GET',
      '/shops',
      JumiaShopsResponseSchema
    );
    return response.shops;
  }

  getRetainedDestinationShops(
    options: RetainedDestinationShopsOptions
  ): Promise<JumiaShop[]> {
    return getJumiaRetainedDestinationShops(
      this.connectionScope(),
      this.accessToken,
      this.tokenExpiresAt?.getTime(),
      options
    );
  }
}
