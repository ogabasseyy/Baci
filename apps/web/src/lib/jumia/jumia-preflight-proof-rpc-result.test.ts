import { beforeEach, expect, it, vi } from 'vitest';
import { proofRpcFixture as f } from './jumia-preflight-proof-rpc.test-fixtures';
import { proofRpcResult } from './jumia-preflight-proof-rpc-result';

beforeEach(async () => {
  const sdk = await vi.importActual<typeof import('@/lib/supabase/scoped')>(
    '@/lib/supabase/scoped'
  );
  f.mock.client.mockImplementation(sdk.createScopedClient);
});

const json = (body?: string) =>
  new Response(body, { headers: { 'content-type': 'application/json' } });

it.each([
  ['empty HTTP body', '', undefined],
  ['missing HTTP body', undefined, undefined],
  ['explicit JSON null', 'null', null],
  ['broken JSON', '{', undefined],
  ['overflowing JSON number', '1e999', undefined],
  ['bounded canonical UUID', JSON.stringify(f.receiptId), f.receiptId],
  [
    'oversize whitespace with a JSON null',
    `${' '.repeat(1_048_576)}null`,
    undefined,
  ],
] as const)('retains the wire record acknowledgement: %s', async (_name, body, expected) => {
  f.mock.wire.mockResolvedValueOnce(json(body));
  expect(await (await f.ports()).recordObservation(f.proof, f.budget())).toBe(
    expected
  );
  expect(f.mock.wire).toHaveBeenCalledTimes(1);
});

it('keeps a literal SQL false stamp definite', async () => {
  f.mock.wire.mockResolvedValueOnce(json('false'));
  expect(await (await f.ports()).stampReceipt(f.receipt, f.budget())).toBe(
    false
  );
  expect(f.mock.wire).toHaveBeenCalledTimes(1);
});

it.each([
  '{"rows":[{"value":1e400}]}',
  '[{"value":-1e400}]',
])('rejects nested non-finite JSON instead of emitting null (%s)', async (body) => {
  await expect(
    proofRpcResult.checkedResponse(
      json(body),
      new AbortController().signal,
      () => 1000
    )
  ).rejects.toThrow('Unconfirmed RPC response');
});

it('refuses a body that arrives after caller cancellation', async () => {
  const read = Promise.withResolvers<void>();
  const abort = new AbortController();
  const cancel = vi.fn();
  const body = new ReadableStream<Uint8Array>(
    {
      pull() {
        read.resolve();
      },
      cancel,
    },
    { highWaterMark: 0 }
  );
  f.mock.wire.mockResolvedValueOnce(new Response(body));

  const observed = (await f.ports()).recordObservation(
    f.proof,
    f.budget(abort)
  );
  await read.promise;
  abort.abort();
  expect(await observed).toBeUndefined();
  await new Promise<void>((resolve) => setImmediate(resolve));
  expect(cancel).toHaveBeenCalledTimes(1);
  expect(f.mock.wire).toHaveBeenCalledTimes(1);
});
