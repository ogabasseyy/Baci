import { createHash } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  type JumiaCreateCommitFrame,
  type JumiaCreateWork,
  makeJumiaCreateProductTransport,
} from './jumia-create-product-transport';
import {
  FEED_ID,
  makeFixture,
  PROOF_ID,
  record,
  TOKEN,
  WIRE_MUTATIONS,
} from './jumia-create-product-transport.test-fixtures';
import { sendJumiaSingleHttpsAttempt } from './jumia-single-https-attempt';

vi.mock('./jumia-single-https-attempt', () => ({
  sendJumiaSingleHttpsAttempt: vi.fn(async () => {
    throw new Error('No synthetic response configured');
  }),
}));

const send = vi.mocked(sendJumiaSingleHttpsAttempt);
function fixture() {
  const scenario = makeFixture();
  send.mockImplementation(scenario.send);
  return scenario;
}

beforeEach(() => {
  send.mockReset();
});
afterEach(() => vi.useRealTimers());

describe('guarded Jumia create', () => {
  it('commits exact immutable scope and body before the fixed direct POST; receipt is not settlement', async () => {
    const { input, start, events, commit } = fixture();
    const result = await start();
    const frame = commit.mock.calls[0][0];
    const [url, init] = send.mock.calls[0];
    expect(events).toEqual(['commit', 'POST']);
    expect(url).toBe(
      'https://vendor-api-staging.jumia.com/feeds/products/create'
    );
    expect(init).toMatchObject({
      method: 'POST',
      redirect: 'error',
      headers: {
        authorization: `Bearer ${TOKEN}`,
        accept: 'application/json',
        'content-type': 'application/json',
      },
    });
    expect(JSON.parse(String(init.body))).toEqual({
      shopId: input.scope.shopId,
      products: [record],
    });
    expect(frame).toMatchObject({
      scope: input.scope,
      batchId: input.batchId,
      epochId: input.epochId,
      feedGroupId: input.feedGroupId,
      attributeSetId: input.attributeSetId,
      categoryCode: 34,
      requestFingerprint: input.requestFingerprint,
      sourceDigest: input.sourceDigest,
      proofId: PROOF_ID,
      sellerSkus: ['S-1'],
      wireSha256: createHash('sha256').update(String(init.body)).digest('hex'),
    });
    expect(Object.isFrozen(frame.scope)).toBe(true);
    expect(Object.isFrozen(frame.sellerSkus)).toBe(true);
    expect(JSON.stringify(frame)).not.toContain(TOKEN);
    expect(result).toEqual({
      kind: 'receipt',
      attemptId: frame.attemptId,
      feedId: FEED_ID,
    });
  });

  it.each([
    ['boolean', () => true],
    ['missing', () => null],
    [
      'replay',
      (frame: JumiaCreateCommitFrame) => ({
        status: 'already_committed',
        frame,
      }),
    ],
    [
      'wrong attempt',
      (frame: JumiaCreateCommitFrame) => ({
        status: 'committed',
        frame: { ...frame, attemptId: FEED_ID },
      }),
    ],
    [
      'wrong scope',
      (frame: JumiaCreateCommitFrame) => ({
        status: 'committed',
        frame: { ...frame, scope: { ...frame.scope, grantRevision: '3' } },
      }),
    ],
    [
      'wrong body',
      (frame: JumiaCreateCommitFrame) => ({
        status: 'committed',
        frame: { ...frame, wireSha256: '0'.repeat(64) },
      }),
    ],
  ] as const)('never POSTs with an ambiguous or non-exact commit: %s', async (_, makeAck) => {
    const { start, commit } = fixture();
    commit.mockImplementationOnce(async (frame) => makeAck(frame));
    expect(await start()).toEqual({ kind: 'not-dispatched' });
    expect(send).not.toHaveBeenCalled();
  });

  it('fails closed when a committed acknowledgment is lost', async () => {
    const { start, commit } = fixture();
    const commitOnce = commit.getMockImplementation();
    commit.mockImplementationOnce(async (frame) => {
      await commitOnce?.(frame);
      throw new Error('synthetic lost acknowledgment');
    });
    expect(await start()).toEqual({ kind: 'not-dispatched' });
    expect(await start()).toEqual({ kind: 'not-dispatched' });
    expect(send).not.toHaveBeenCalled();
  });

  it('ignores a late acknowledgment even if the commit port ignores abort', async () => {
    vi.useFakeTimers();
    const { start, commit } = fixture();
    const late = Promise.withResolvers<unknown>();
    commit.mockImplementationOnce(() => late.promise);
    const result = start();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(await result).toEqual({ kind: 'not-dispatched' });
    late.resolve({ status: 'committed', frame: commit.mock.calls[0][0] });
    expect(send).not.toHaveBeenCalled();
  });

  it('does not send when cancelled at the acknowledged commit edge', async () => {
    const { input, start, commit } = fixture();
    const abort = new AbortController();
    commit.mockImplementationOnce(async (frame) => {
      abort.abort();
      return { status: 'committed', frame };
    });
    expect(await start(input, abort.signal)).toEqual({
      kind: 'not-dispatched',
    });
    expect(send).not.toHaveBeenCalled();
  });

  it('preserves the admitted bytes when the caller replaces the source records during commit', async () => {
    const { input, start, commit } = fixture();
    commit.mockImplementationOnce(async (frame) => {
      input.products[0].sellerSku = 'REPLACEMENT';
      return { status: 'committed', frame };
    });
    const result = await start();
    expect(result.kind).toBe('receipt');
    expect(
      JSON.parse(String(send.mock.calls[0][1].body)).products[0].sellerSku
    ).toBe('S-1');
  });

  it('bounds a stalled response even when the sender ignores the deadline signal', async () => {
    vi.useFakeTimers();
    const { start, commit } = fixture();
    send.mockImplementationOnce(() => new Promise<Response>(() => undefined));
    const result = start();
    await vi.advanceTimersByTimeAsync(10_001);
    expect(await result).toEqual({
      kind: 'unknown',
      attemptId: commit.mock.calls[0][0].attemptId,
    });
    expect(send.mock.calls[0][1].signal?.aborted).toBe(true);
    expect(await start()).toEqual({ kind: 'not-dispatched' });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('refuses non-singleton credential evidence before asking for a commit', async () => {
    const { start, commit, getCredential } = fixture();
    const credential = await getCredential();
    getCredential.mockResolvedValueOnce({
      ...credential,
      activeBusinessClientCodes: ['NG-RETAIL', 'NG-EXPRESS'],
    });
    expect(await start()).toEqual({ kind: 'not-dispatched' });
    expect(commit).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it('refuses array-like credential evidence before asking for a commit', async () => {
    const { start, commit, getCredential } = fixture();
    getCredential.mockResolvedValueOnce({
      ...(await getCredential()),
      activeBusinessClientCodes: {
        0: 'NG-RETAIL',
        length: 1,
      } as unknown as string[],
    });
    expect(await start()).toEqual({ kind: 'not-dispatched' });
    expect(commit).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it('refuses a Nigerian USD price even when the selection and credential agree', async () => {
    const { input, start, commit, getCredential } = fixture();
    const invalid = {
      ...input,
      scope: { ...input.scope, localCurrency: 'USD' },
      products: [
        {
          ...record,
          businessClients: [
            {
              businessClientCode: 'NG-RETAIL',
              price: { currency: 'USD', value: 100 },
            },
          ],
        },
      ],
    } as unknown as JumiaCreateWork;
    getCredential.mockResolvedValueOnce({
      ...(await getCredential()),
      scope: invalid.scope,
    });
    expect(await start(invalid)).toEqual({ kind: 'not-dispatched' });
    expect(commit).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it.each(
    WIRE_MUTATIONS
  )('does not commit an out-of-scope wire payload: %s', async (_, mutation) => {
    const { input, start, commit } = fixture();
    expect(
      await start({ ...input, products: [{ ...record, ...mutation }] })
    ).toEqual({
      kind: 'not-dispatched',
    });
    expect(commit).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it.each([
    ['401', () => new Response('unauthorized', { status: 401 })],
    [
      'redirect',
      () =>
        new Response(null, {
          status: 307,
          headers: { location: 'https://synthetic.example/other' },
        }),
    ],
    [
      'malformed receipt',
      () =>
        new Response('{"feedId":"not-an-id"}', {
          status: 201,
          headers: { 'content-type': 'application/json' },
        }),
    ],
    [
      'lost response',
      () => {
        throw new Error(TOKEN);
      },
    ],
  ] as const)('consumes once across concurrent and repeated calls after %s', async (_, respond) => {
    const { input, start, getCredential, commit } = fixture();
    const dispatch = makeJumiaCreateProductTransport({ getCredential, commit });
    const signal = new AbortController().signal;
    send.mockImplementationOnce(async () => respond());
    const [first, duplicateLocal, duplicateAcrossInstances] = await Promise.all(
      [dispatch(input, signal), dispatch(input, signal), start()]
    );
    expect(first).toEqual({
      kind: 'unknown',
      attemptId: commit.mock.calls[0][0].attemptId,
    });
    expect(duplicateLocal).toEqual({ kind: 'not-dispatched' });
    expect(duplicateAcrossInstances).toEqual({ kind: 'not-dispatched' });
    expect(await start()).toEqual({ kind: 'not-dispatched' });
    expect(send).toHaveBeenCalledTimes(1);
  });
});
