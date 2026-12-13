import { vi } from 'vitest';
import { runJumiaPreflightPage } from './run-jumia-preflight-page';

const terminalPage = { products: [], isLastPage: true, nextToken: null };
type Dependencies = Parameters<typeof runJumiaPreflightPage>[2];
type PreparePage = Dependencies['preparePage'];
type Prepared = Extract<Awaited<ReturnType<PreparePage>>, { kind: 'prepared' }>;
type SendPage = Prepared['send'];

function setup() {
  const scope = { bindingId: 'run-1', shopId: 'shop-1', sellerSku: 'sku-1' };
  const claim = {
    merchantId: 'merchant-1',
    integrationId: 'integration-1',
    authorizationId: 'authorization-1',
    environment: 'staging' as const,
    businessClientCode: 'NG',
    scope,
    checkpoint: {
      scope: { ...scope },
      pageCap: 32,
      successfulPages: 1,
      expectedCursor: ' opaque +/= ',
      tokenHistory: [' opaque +/= '],
    },
  };
  const controller = new AbortController();
  const budget = {
    deadline: performance.now() + 50,
    signal: controller.signal,
  };
  const consume = vi.fn<() => boolean>().mockReturnValue(true);
  const reserve = vi
    .fn<Dependencies['reserve']>()
    .mockResolvedValue({ consume });
  const sendPage = vi.fn<SendPage>(async (admit) =>
    admit()
      ? {
          kind: 'success',
          body: { products: [], isLastPage: false, nextToken: ' next +/= ' },
        }
      : { kind: 'temporary-failure', phase: 'not-sent', reason: 'admission' }
  );
  const preparePage = vi.fn<PreparePage>(async (request) => ({
    kind: 'prepared',
    request,
    send: sendPage,
  }));
  const run = () =>
    runJumiaPreflightPage(claim, budget, { reserve, preparePage });
  return {
    claim,
    controller,
    budget,
    consume,
    reserve,
    preparePage,
    sendPage,
    run,
  };
}

export type { SendPage };
export { setup, terminalPage };
