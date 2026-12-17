import { describe, expect, it } from 'vitest';
import {
  type JumiaCreateSettlementEvidence,
  type JumiaCreateSettlementPorts,
  reconcileJumiaCreateStep,
} from './jumia-create-settlement';
import {
  catalog,
  feed,
  fixture,
  id,
  type Reading,
  work,
} from './jumia-create-settlement.test-fixtures';

describe('protected creation settlement', () => {
  it('settles rejected siblings from the original feed; verifies successes only after the last exact-SKU page', async () => {
    const token = ' continuation/+?=é ';
    const f = fixture(work(), [
      feed(['COMPLETED', 'FAILED']),
      catalog({ match: true, token }),
      catalog(),
    ]);
    expect(await f.step()).toBe('progressed');
    expect(f.checkpoint()).toMatchObject({
      stage: 'catalog',
      rows: [{ kind: 'pending' }, { kind: 'rejected' }],
    });
    expect(await f.step()).toBe('progressed');
    expect(f.checkpoint()).toMatchObject({
      stage: 'catalog',
      tokens: [token],
      rows: [{ kind: 'pending' }, { kind: 'rejected' }],
    });
    expect(await f.step()).toBe('finished');
    expect(f.checkpoint()).toMatchObject({
      stage: 'finished',
      rows: [
        { kind: 'created', productId: id(9), variationId: id(10) },
        { kind: 'rejected' },
      ],
    });
    expect(await f.step()).toBe('finished');
    expect(f.gets()).toEqual([
      { kind: 'feed' },
      { kind: 'catalog', sellerSku: ' SKU/+&=? Exact ', cursor: null },
      { kind: 'catalog', sellerSku: ' SKU/+&=? Exact ', cursor: token },
    ]);
    expect(f.events).toEqual([
      'reserve',
      'consume',
      'GET',
      'save',
      'reserve',
      'consume',
      'GET',
      'save',
      'reserve',
      'consume',
      'GET',
      'save',
    ]);
  });

  it.each<readonly [string, Reading]>([
    ['wrong receipt', feed(['COMPLETED', 'FAILED'], { feedSid: id(19) })],
    ['wrong type', feed(['COMPLETED', 'FAILED'], { feedType: 'STOCK_UPDATE' })],
    [
      'nonterminal status',
      feed(['COMPLETED', 'FAILED'], { status: 'PROCESSING' }),
    ],
    [
      'duplicate SKU',
      feed(['COMPLETED', 'FAILED'], {}, { sellerSKU: ' SKU/+&=? Exact ' }),
    ],
    ['unknown item status', feed(['COMPLETED', 'REJECTED'])],
    ['missing items', feed(['COMPLETED'], { total: 2, failed: 1 })],
    [
      'counter conflict',
      feed(['COMPLETED', 'FAILED'], { completed: 2, failed: 0 }),
    ],
    ['malformed details', feed(['COMPLETED', 'FAILED'], { createdBy: null })],
    ['partial details', { ...feed(['COMPLETED', 'FAILED']), complete: false }],
  ])('keeps all outcomes held with %s', async (_name, body) => {
    const f = fixture(work(), [body, body, body]);
    expect(await f.step()).toBe('progressed');
    expect(f.checkpoint()).toMatchObject({ stage: 'feed', spent: 1 });
    expect(await f.step()).toBe('progressed');
    expect(await f.step()).toBe('finished');
    expect(await f.step()).toBe('finished');
    expect(f.gets()).toHaveLength(3);
    expect(f.checkpoint()).toMatchObject({
      stage: 'finished',
      rows: [{ kind: 'unresolved' }, { kind: 'unresolved' }],
    });
  });

  it.each<readonly [string, Reading[]]>([
    ['wrong shop', [catalog({ match: true, wrongShop: true })]],
    ['wrong country', [catalog({ match: true, wrongCountry: true })]],
    ['wrong business client', [catalog({ match: true, wrongClient: true })]],
    [
      'duplicate business client',
      [catalog({ match: true, duplicateClient: true })],
    ],
    [
      'deleted business client',
      [catalog({ match: true, deletedClient: true })],
    ],
    ['wrong parent SKU', [catalog({ match: true, wrongParent: true })]],
    ['wrong variation value', [catalog({ match: true, wrongVariation: true })]],
    ['malformed page', [catalog({ malformed: true })]],
    [
      'duplicate exact readback across pages',
      [catalog({ match: true, token: 'a' }), catalog({ match: true })],
    ],
    [
      'cursor cycle',
      [catalog({ match: true, token: 'a' }), catalog({ token: 'a' })],
    ],
    [
      'inconsistent pagination envelope',
      [catalog({ match: true, token: 'a', lastPage: true })],
    ],
  ])('leaves the successful item unresolved on %s without erasing its rejected sibling', async (_name, pages) => {
    const f = fixture(work(), [feed(['COMPLETED', 'FAILED']), ...pages]);
    for (let step = 0; step <= pages.length; step++) await f.step();
    expect(f.checkpoint()).toMatchObject({
      stage: 'finished',
      rows: [{ kind: 'unresolved' }, { kind: 'rejected' }],
    });
  });

  it('does not match a readback product that conflicts with the optional feed productSid', async () => {
    const f = fixture(work(), [
      feed(['COMPLETED', 'FAILED'], {}, {}, id(19)),
      catalog({ match: true }),
    ]);
    await f.step();
    expect(await f.step()).toBe('finished');
    expect(f.checkpoint()).toMatchObject({
      rows: [{ kind: 'unresolved' }, { kind: 'rejected' }],
    });
  });

  it.each([
    ['same product, distinct variations', id(9), id(12), 'created'],
    ['same variation reused twice', id(9), id(10), 'unresolved'],
    [
      'same local family split across provider products',
      id(12),
      id(13),
      'unresolved',
    ],
  ])('settles two completed siblings conservatively: %s', async (_label, productId, variationId, kind) => {
    const f = fixture(work(), [
      feed(['COMPLETED', 'COMPLETED']),
      catalog({ match: true }),
      catalog({ match: true, second: true, productId, variationId }),
    ]);
    expect(await f.step()).toBe('progressed');
    expect(await f.step()).toBe('progressed');
    expect(f.checkpoint()).toMatchObject({
      rows: [{ kind: 'matched' }, { kind: 'pending' }],
    });
    expect(await f.step()).toBe('finished');
    expect(f.checkpoint()).toMatchObject({ rows: [{ kind }, { kind }] });
  });

  it('forwards only normalized point-in-time evidence for the reserved observation', async () => {
    const f = fixture(work(), [
      feed(
        ['COMPLETED', 'FAILED'],
        { reportUrl: 'https://example.test/sensitive' },
        { errorMessage: 'private provider message' }
      ),
      catalog({ match: true, token: ' a/+ ' }),
      catalog(),
    ]);
    const evidence: (JumiaCreateSettlementEvidence | undefined)[] = [];
    const ports: JumiaCreateSettlementPorts = {
      ...f.ports,
      async save(expected, checkpoint, signal, observation) {
        evidence.push(observation);
        return f.ports.save(expected, checkpoint, signal, observation);
      },
    };
    const step = () =>
      reconcileJumiaCreateStep(ports, new AbortController().signal);
    await step();
    await step();
    await step();
    expect(evidence).toEqual([
      {
        kind: 'feed',
        feedId: id(11),
        feedType: 'ProductCreate',
        feedSource: 'API',
        status: 'COMPLETED',
        total: 2,
        completed: 1,
        failed: 1,
        rows: [
          {
            sellerSku: ' SKU/+&=? Exact ',
            productId: null,
            status: 'COMPLETED',
          },
          { sellerSku: 'S-2', productId: null, status: 'FAILED' },
        ],
      },
      {
        kind: 'catalog',
        nextToken: ' a/+ ',
        productIds: [id(9)],
        variationIds: [id(10)],
        witnesses: [
          {
            productId: id(9),
            variationId: id(10),
            sellerSkuSha256:
              '0fb5c78e54bc8b3d9535527306a0c2ee1f2286591cd9d1b0ee1c297bf2f8dc8a',
          },
        ],
        rows: [
          {
            shopId: id(4),
            productId: id(9),
            variationId: id(10),
            sellerSku: ' SKU/+&=? Exact ',
            parentSku: 'parent-controller',
            variation: '1',
            businessClientCode: 'jumia-ng',
            countryCode: 'NG',
          },
        ],
      },
      {
        kind: 'catalog',
        nextToken: null,
        rows: [],
        productIds: [],
        variationIds: [],
        witnesses: [],
      },
    ]);
  });

  it('keeps preflight-negative and absent evidence from turning into success', async () => {
    const f = fixture(work(), [
      feed(['COMPLETED', 'FAILED']),
      ...Array.from({ length: 8 }, () => catalog()),
    ]);
    for (let step = 0; step < 8; step++)
      expect(await f.step()).toBe('progressed');
    expect(await f.step()).toBe('finished');
    expect(await f.step()).toBe('finished');
    expect(f.checkpoint()).toMatchObject({
      rows: [{ kind: 'unresolved', reason: 'not-found' }, { kind: 'rejected' }],
    });
    expect(f.gets()).toHaveLength(9);
  });
});
