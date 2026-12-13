import type { Mock } from 'vitest';

/** The suite owns hoisted mocks and hook state. Register cases against this
 * same fixture without importing the test module or loading the route again. */
export type SelfAuthorizationQuotaFixture = {
  f: Record<
    | 'burn'
    | 'claim'
    | 'claimLease'
    | 'consume'
    | 'createRecovery'
    | 'csrf'
    | 'decrypt'
    | 'feature'
    | 'getUser'
    | 'legacy'
    | 'manage'
    | 'persist'
    | 'preserve'
    | 'release'
    | 'releaseLease'
    | 'reserve'
    | 'selectRpc'
    | 'send',
    Mock
  > & { retained: boolean };
  origin: string;
  clientId: string;
  replacement: string;
  discovery: { operation: string; refreshToken: string };
  selection: { discoveryId: string; selectedShopIds: string[] };
  post: (
    body: Record<string, unknown>,
    signal?: AbortSignal
  ) => Promise<Response>;
  payload: (url: string, body: unknown, status?: number) => Response;
  includeRemainingShop: () => void;
  partialSelectionReceipt: (
    authorizationId: string | null,
    inserted?: boolean
  ) => {
    data: {
      shop_id: string;
      integration_id: string;
      authorization_id: string | null;
      inserted: boolean;
    }[];
    error: null;
  };
};
