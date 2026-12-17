import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  type JumiaCreateFinalize,
  makeJumiaCreatePreparation,
} from './jumia-create-prepare';
import {
  fixture,
  id,
  NOW,
  withVariantFamily,
} from './jumia-create-prepare.test-fixtures';

beforeEach(() => {
  vi.spyOn(Date, 'now').mockReturnValue(NOW);
});
afterEach(() => {
  vi.restoreAllMocks();
});

type Committed = ReturnType<ReturnType<typeof fixture>['committed']>;

it.each([
  ['uncertain acknowledgment', () => null],
  ['bare SQL statement result', (r) => r.frames],
  ['provisional envelope', (r) => ({ ...r, status: 'provisional' })],
  ['partial array', (r) => ({ ...r, frames: r.frames.slice(0, 1) })],
  ['extra frame', (r) => ({ ...r, frames: [...r.frames, r.frames[0]] })],
  ['reordered packs', (r) => ({ ...r, frames: r.frames.toReversed() })],
  ['unexpected fields', (r) => ({ ...r, readback: true })],
  [
    'property getter',
    (r) => ({
      status: 'committed',
      get frames() {
        return r.frames;
      },
    }),
  ],
  [
    'hidden frame field',
    (r) => {
      Object.defineProperty(r.frames[1], 'readback', { value: true });
      return r;
    },
  ],
  [
    'unexpected frame fields',
    (r) => ({ ...r, frames: [{ ...r.frames[0], products: [] }, r.frames[1]] }),
  ],
  ['duplicate feed group', (r) => withChangedFrame(r, { feedGroupId: id(50) })],
  ['mismatched batch', (r) => withChangedFrame(r, { batchId: id(71) })],
  ['mismatched proof', (r) => withChangedFrame(r, { proofId: id(71) })],
  ['mismatched epoch', (r) => withChangedFrame(r, { epochId: id(71) })],
  [
    'mismatched source digest',
    (r) => withChangedFrame(r, { sourceDigest: 'b'.repeat(64) }),
  ],
  [
    'mismatched request fingerprint',
    (r) => withChangedFrame(r, { requestFingerprint: 'c'.repeat(64) }),
  ],
  [
    'mismatched wire digest',
    (r) => withChangedFrame(r, { wireSha256: 'b'.repeat(64) }),
  ],
  ['mismatched SKU', (r) => withChangedFrame(r, { sellerSkus: ['SOURCE-1'] })],
  [
    'mismatched scope revision',
    (r) =>
      withChangedFrame(r, {
        scope: { ...r.frames[1].scope, grantRevision: '3' },
      }),
  ],
  [
    'expired proof',
    (r) => ({ ...r, frames: r.frames.map((f) => ({ ...f, expiresAt: NOW })) }),
  ],
  [
    'impossibly distant expiry',
    (r) => ({
      ...r,
      frames: r.frames.map((f) => ({ ...f, expiresAt: NOW + 30_001 })),
    }),
  ],
  [
    'inconsistent expiry',
    (r) => withChangedFrame(r, { expiresAt: NOW + 5_001 }),
  ],
] satisfies [
  string,
  (receipt: Committed) => unknown,
][])('returns no partial work after %s', async (_case, replace) => {
  const { selection, committed } = fixture();
  const finalize = vi.fn<JumiaCreateFinalize>(async (_batch, _proof, packs) =>
    replace(committed(packs))
  );
  const prepare = makeJumiaCreatePreparation(finalize);
  expect(await prepare(selection, new AbortController().signal)).toBeNull();
  expect(finalize).toHaveBeenCalledTimes(1);
});

function withChangedFrame(r: Committed, fields: Record<string, unknown>) {
  return { ...r, frames: [r.frames[0], { ...r.frames[1], ...fields }] };
}

it.each([
  ['exact order', ['Z-128', 'A-256'], true],
  ['reversed order', ['A-256', 'Z-128'], false],
] as const)('accepts the complete variant family only with %s', async (_name, skuEcho, accepted) => {
  const { selection, committed } = fixture();
  withVariantFamily(selection.inputs[1]);
  const finalize = vi.fn<JumiaCreateFinalize>(async (_batch, _proof, packs) => {
    expect(JSON.parse(packs[0].wireBody)).toMatchObject({
      products: [
        {
          sellerSku: 'Z-128',
          parentSku: 'Z-128',
          variation: '128 GB',
          stock: 7,
        },
        {
          sellerSku: 'A-256',
          parentSku: 'Z-128',
          variation: '256 GB',
          stock: 4,
        },
      ],
    });
    return committed(packs, [...skuEcho]);
  });

  const result = await makeJumiaCreatePreparation(finalize)(
    selection,
    new AbortController().signal
  );

  expect(finalize).toHaveBeenCalledTimes(1);
  if (accepted)
    expect(result?.[0].products.map((p) => p.sellerSku)).toEqual([
      'Z-128',
      'A-256',
    ]);
  else expect(result).toBeNull();
});
