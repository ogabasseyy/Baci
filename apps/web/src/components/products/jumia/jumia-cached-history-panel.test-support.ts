import { afterEach, beforeEach, vi } from 'vitest';
import {
  encodeJumiaProductExportBatchCursor,
  jumiaProductExportBatchDetailQuerySchema,
} from '../../../schemas/jumia/product-export-batch-control';

export const selection = {
  merchantId: '10000000-0000-4000-8000-000000000001',
  batchId: '30000000-0000-4000-8000-000000000003',
};
const createdAt = '2026-12-02T12:00:00.123456+00:00';
const item = {
  id: '50000000-0000-4000-8000-000000000005',
  sourceProductId: '70000000-0000-4000-8000-000000000007',
  sourceVariantId: null,
  batchFeedId: '60000000-0000-4000-8000-000000000006',
  submissionStatus: 'completed',
  duplicateCheckStatus: 'found',
  createdAt,
};
const feed = {
  id: item.batchFeedId,
  feedId: 'saved-receipt',
  status: 'completed',
  chunkIndex: 0,
  createdAt,
};
export const itemCursor = encodeJumiaProductExportBatchCursor(
  { ...selection, kind: 'item' },
  item
);
export const feedCursor = encodeJumiaProductExportBatchCursor(
  { ...selection, kind: 'feed' },
  feed
);
export const batch = {
  id: selection.batchId,
  status: 'completed',
  totalItems: 60,
  cancelledItems: 3,
  businessClientCode: 'test-ng',
  countryCode: 'NG',
  integrationId: '40000000-0000-4000-8000-000000000004',
  createdAt,
  updatedAt: createdAt,
};
export const items = {
  batch,
  section: 'items',
  items: [item],
  feeds: [],
  nextCursor: null,
};
export const feeds = {
  batch,
  section: 'feeds',
  items: [],
  feeds: [feed],
  nextCursor: null,
};

export function useMockR2Detail() {
  const requests: {
    batchId: string;
    merchantId: string;
    section: 'items' | 'feeds';
    cursor: string | null;
    signal: RequestInit['signal'];
    respond: (body: unknown, status?: number) => void;
  }[] = [];
  beforeEach(() => {
    requests.length = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn((input: string, init: RequestInit) => {
        const url = new URL(input, 'https://synthetic.example');
        const match = url.pathname.match(
          /^\/api\/marketplace\/jumia\/products\/export-batches\/([^/]+)$/
        );
        const batchId = match?.[1];
        if (
          !batchId ||
          !input.startsWith('/') ||
          init.method !== 'GET' ||
          init.body ||
          init.credentials !== 'same-origin' ||
          init.cache !== 'no-store' ||
          init.redirect !== 'error' ||
          !init.signal
        ) {
          throw new Error('Not a scoped R2 read');
        }
        const query = jumiaProductExportBatchDetailQuerySchema(batchId).parse(
          url.searchParams
        );
        return new Promise<Response>((resolve) => {
          requests.push({
            batchId,
            merchantId: query.merchantId,
            section: query.section,
            cursor: url.searchParams.get('cursor'),
            signal: init.signal,
            respond: (body, status = 200) =>
              resolve(new Response(JSON.stringify(body), { status })),
          });
        });
      })
    );
  });
  afterEach(() => vi.unstubAllGlobals());

  return {
    requests,
    request: (section: 'items' | 'feeds', index = 0) => {
      const request = requests.filter((entry) => entry.section === section)[
        index
      ];
      if (!request) throw new Error(`Missing ${section} request ${index}`);
      return request;
    },
  };
}
