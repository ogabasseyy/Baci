import { beforeEach, describe, expect, it, vi } from 'vitest';
import { makeJumiaCreateReadOnce } from './jumia-create-read-once';
import {
  feedUrl,
  fixture,
  opaque,
  reply,
  sellerSku,
  token,
  unavailable,
} from './jumia-create-read-once.test-fixtures';
import type { JumiaCreateSettlementFrame } from './jumia-create-settlement';
import { id } from './jumia-create-settlement.test-fixtures';
import { sendJumiaSingleHttpsAttempt } from './jumia-single-https-attempt';

vi.mock('./jumia-single-https-attempt', () => ({
  sendJumiaSingleHttpsAttempt: vi.fn(),
}));

const send = vi.mocked(sendJumiaSingleHttpsAttempt);
const mayStart = () => true;
beforeEach(() => {
  send.mockReset();
});

describe('Jumia create settlement read', () => {
  it('checks the one-shot handoff at the wire even after a reserved frame was built', async () => {
    const { frame, readUntil, credential, signal } = fixture();
    let open = true;
    const read = makeJumiaCreateReadOnce(
      frame,
      readUntil,
      credential,
      () => open
    );
    open = false;
    expect(await read(frame, signal)).toEqual(unavailable);
    expect(send).not.toHaveBeenCalled();
  });

  it('sends only one fixed authenticated GET to the original feed', async () => {
    const { frame, readUntil, credential, signal } = fixture();
    const read = makeJumiaCreateReadOnce(
      frame,
      readUntil,
      credential,
      mayStart
    );
    send.mockImplementation(async (url) => reply(url, '{"feedItems":[]}'));

    const [accepted, rejected] = await Promise.all([
      read(structuredClone(frame), signal),
      read(frame, signal),
    ]);

    expect(send).toHaveBeenCalledExactlyOnceWith(
      feedUrl,
      expect.objectContaining({
        method: 'GET',
        redirect: 'error',
        cache: 'no-store',
        signal: expect.any(AbortSignal),
        headers: {
          authorization: `Bearer ${token}`,
          accept: 'application/json',
          'cache-control': 'no-cache, no-store',
        },
      })
    );
    expect(send.mock.calls[0]?.[1].body).toBeUndefined();
    expect(accepted).toEqual({
      status: 200,
      complete: true,
      hasContentRange: false,
      body: { feedItems: [] },
    });
    expect(rejected).toEqual(unavailable);
  });

  it.each([
    opaque,
    null,
  ])('requests the production catalog with exact SKU, shop and cursor %s', async (cursor) => {
    const { frame, readUntil, credential, signal } = fixture('catalog', cursor);
    frame.work.scope.environment = 'production';
    credential.scope.environment = 'production';
    send.mockImplementation(async (url) => reply(url, '{"products":[]}'));

    const output = await makeJumiaCreateReadOnce(
      frame,
      readUntil,
      credential,
      mayStart
    )(frame, signal);

    expect(output).toMatchObject({ complete: true });
    const requestUrl = send.mock.calls[0]?.[0];
    if (!requestUrl) throw new Error('Expected a catalog GET');
    const url = new URL(requestUrl);
    expect(url.origin + url.pathname).toBe(
      'https://vendor-api.jumia.com/catalog/products'
    );
    expect([...url.searchParams]).toEqual([
      ['shopId', id(4)],
      ['sellerSku', sellerSku],
      ...(cursor === null ? [] : [['token', opaque]]),
    ]);
  });

  it('uses a private snapshot after caller changes to the frame and bearer source', async () => {
    const { frame, readUntil, credential, signal } = fixture();
    const original = structuredClone(frame);
    const read = makeJumiaCreateReadOnce(
      frame,
      readUntil,
      credential,
      mayStart
    );
    frame.work.feedId = id(99);
    frame.work.checkpoint.revision++;
    credential.scope.shopId = id(42);
    credential.activeBusinessClientCodes[0] = 'other';
    credential.accessToken = 'synthetic-new-token';
    send.mockImplementation(async (url) => reply(url, '{}'));

    expect(await read(frame, signal)).toEqual(unavailable);
    expect(send).not.toHaveBeenCalled();
    expect(await read(original, signal)).toMatchObject({ complete: true });
    expect(send.mock.calls[0]).toEqual([
      feedUrl,
      expect.objectContaining({
        headers: expect.objectContaining({ authorization: `Bearer ${token}` }),
      }),
    ]);
  });

  it.each([
    [
      'grant revision',
      (f: JumiaCreateSettlementFrame) => {
        f.work.scope.grantRevision = '8';
      },
    ],
    [
      'reservation generation',
      (f: JumiaCreateSettlementFrame) => {
        f.work.generation = '2';
      },
    ],
    [
      'reserved spend',
      (f: JumiaCreateSettlementFrame) => {
        if (f.work.checkpoint.stage === 'catalog') f.work.checkpoint.spent++;
      },
    ],
    [
      'item scope',
      (f: JumiaCreateSettlementFrame) => {
        f.work.items.pop();
      },
    ],
    [
      'opaque token',
      (f: JumiaCreateSettlementFrame) => {
        if (f.read.kind === 'catalog')
          Object.assign(f.read, { cursor: opaque.trim() });
      },
    ],
  ] as const)('rejects mismatched %s', async (_name, mutate) => {
    const { frame, readUntil, credential, signal } = fixture('catalog');
    const candidate = structuredClone(frame);
    const read = makeJumiaCreateReadOnce(
      frame,
      readUntil,
      credential,
      mayStart
    );
    mutate(candidate);
    expect(await read(candidate, signal)).toEqual(unavailable);
    expect(send).not.toHaveBeenCalled();
  });

  it.each([
    'scope',
    'client',
    'extra-client',
    'bearer',
    'expired',
    'grant-number',
  ] as const)('rejects invalid credential or authority: %s', async (defect) => {
    const { frame, readUntil, credential, signal } = fixture();
    if (defect === 'scope') credential.scope.authorizationId = id(55);
    if (defect === 'client')
      credential.activeBusinessClientCodes[0] = 'unbound';
    if (defect === 'extra-client')
      credential.activeBusinessClientCodes.push('unbound');
    if (defect === 'bearer') credential.accessToken += '\n';
    if (defect === 'expired') credential.expiresAt = Date.now() - 10;
    if (defect === 'grant-number') {
      frame.work.scope.grantRevision = '9999999999999999999';
      credential.scope.grantRevision = frame.work.scope.grantRevision;
    }
    expect(
      await makeJumiaCreateReadOnce(
        frame,
        readUntil,
        credential,
        mayStart
      )(frame, signal)
    ).toEqual(unavailable);
    expect(send).not.toHaveBeenCalled();
  });

  it.each([
    'changed cursor',
    'wrong kind',
    'unreserved',
    'unsafe feed',
  ] as const)('rejects invalid factory frame: %s', async (defect) => {
    const args = fixture(defect === 'changed cursor' ? 'catalog' : 'feed');
    if (defect === 'changed cursor')
      args.frame.read = { kind: 'catalog', sellerSku, cursor: null };
    if (defect === 'wrong kind')
      args.frame.read = { kind: 'catalog', sellerSku, cursor: opaque };
    if (defect === 'unreserved')
      args.frame.work.checkpoint = {
        stage: 'feed',
        revision: 0,
        spent: 0,
        issue: null,
      };
    if (defect === 'unsafe feed') args.frame.work.feedId = '../orders/cancel';
    const { frame, readUntil, credential, signal } = args;
    expect(
      await makeJumiaCreateReadOnce(
        frame,
        readUntil,
        credential,
        mayStart
      )(frame, signal)
    ).toEqual(unavailable);
    expect(send).not.toHaveBeenCalled();
  });
});
