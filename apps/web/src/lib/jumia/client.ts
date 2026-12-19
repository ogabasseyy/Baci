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
import { type JumiaShop, JumiaShopsResponseSchema } from '@/schemas/jumia';
import {
  createRetainedJumiaWebTransport,
  type RetainedJumiaWebOptions,
} from './create-retained-jumia-web-transport';
import type {
  IntegrationOptions,
  JumiaClientOptions,
  OrderSend,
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
  private orderSend?: OrderSend;
  private retainedTransport?: ReturnType<typeof createJumiaRetainedTransport>;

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
    options?: IntegrationOptions
  ): Promise<JumiaClient> {
    const config = await loadJumiaIntegrationConfig(
      supabase,
      merchantId,
      integrationId,
      options
    );
    if (!options?.retainedTransport) {
      const client = new JumiaClient(config);
      client.orderSend = options?.vpsOrderSend;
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

  bindWebOrderSend(createSend: () => OrderSend): void {
    const alreadyBound = !!this.orderSend || !!this.retainedTransport;
    const denied = closed('binding');
    const reject = () => Promise.reject(denied);
    this.orderSend = reject;
    if (this.retainedTransport) this.retainedTransport = reject;
    if (alreadyBound) throw denied;
    const send = createSend();
    if (typeof send !== 'function') throw denied;
    this.orderSend = send;
  }

  bindRetainedWebTransport(options: RetainedJumiaWebOptions): void {
    // Failed opt-in must not leave the legacy transport usable.
    const alreadyBound = !!this.retainedTransport || !!this.orderSend;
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
      // Never replay a metered refresh without a durable fence.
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
    this.refreshToken = updates.refreshToken ?? this.refreshToken;
    if (updates.tokenExpiresAt !== undefined)
      this.tokenExpiresAt = updates.tokenExpiresAt;
    if (updates.refreshTokenExpiresAt !== undefined)
      this.refreshTokenExpiresAt = updates.refreshTokenExpiresAt;
    this.clientId = updates.clientId ?? this.clientId;
    this.authorizationRotationVersion =
      updates.authorizationRotationVersion ?? this.authorizationRotationVersion;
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
    if (!this.accessToken)
      throw new JumiaApiError(401, 'No access token available');
    return this.accessToken;
  }

  private async fetchWithThrottle(
    url: string,
    init: RequestInit
  ): Promise<Response> {
    await waitForJumiaRequestSlot(this.merchantId);
    if (this.orderSend) return this.orderSend(url, init);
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
      },
      this.orderSend !== undefined && method !== 'GET'
    );
  }

  async getShops(): Promise<JumiaShop[]> {
    const res = await this.request('GET', '/shops', JumiaShopsResponseSchema);
    return res.shops;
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
