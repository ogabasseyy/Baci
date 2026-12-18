import { afterEach, describe, expect, it, vi } from 'vitest';
import { runJumiaPreflightProofObservation } from './jumia-preflight-proof-observation';
import {
  ACCEPTED_TICKET,
  BATCH,
  ENROLLMENT_TICKET,
  NOW,
  OBSERVATION,
  ORIGIN,
  RESULT,
  SHOP,
  scenario,
  shopResponse,
} from './jumia-preflight-proof-observation.test-fixtures';
import { createJumiaPreflightShopsTransport } from './jumia-preflight-shops-transport';

afterEach(() => vi.restoreAllMocks());

describe('runJumiaPreflightProofObservation', () => {
  it.each([
    'enrollment',
    'accepted-proof',
  ] as const)('uses one admitted real transport observation for %s', async (kind) => {
    const { input, target, ticket, consume, ports } = scenario(kind);
    const send = vi.fn(async (_url: string, _init: RequestInit) =>
      shopResponse()
    );
    ports.prepareObservation.mockImplementation(async (bound) => {
      const transport = createJumiaPreflightShopsTransport(
        bound.scope,
        {
          ...bound.scope,
          accessToken: 'synthetic.token',
          tokenExpiresAt: NOW + 40_000,
        },
        send
      );
      return {
        observationId: bound.observationId,
        grantRevision: bound.grantRevision,
        observe: transport.observe,
      };
    });

    await expect(
      runJumiaPreflightProofObservation(input, ports)
    ).resolves.toEqual(
      kind === 'enrollment' ? { kind: 'enrolled' } : { kind: 'stamped' }
    );

    const budget = {
      deadline: expect.any(Number),
      signal: expect.any(AbortSignal),
      isCurrent: expect.any(Function),
    };
    expect(ports.chooseTarget).toHaveBeenCalledExactlyOnceWith(
      'staging',
      budget
    );
    expect(ports.beginObservation).toHaveBeenCalledExactlyOnceWith(
      'staging',
      target,
      budget
    );
    expect(ports.prepareObservation).toHaveBeenCalledExactlyOnceWith(
      ticket,
      budget
    );
    expect(ports.reserveObservation).toHaveBeenCalledExactlyOnceWith(budget);
    expect(send).toHaveBeenCalledExactlyOnceWith(
      `${ORIGIN}/shops`,
      expect.objectContaining({ method: 'GET', redirect: 'manual' })
    );
    expect(ports.recordObservation).toHaveBeenCalledExactlyOnceWith(
      ticket,
      budget
    );
    expect(ports.recordObservation.mock.calls[0]?.[0]).toBe(
      ports.prepareObservation.mock.calls[0]?.[0]
    );
    expect(
      Object.isFrozen(ports.prepareObservation.mock.calls[0]?.[0]?.scope)
    ).toBe(true);
    const dispatchOrder = [
      ports.isEnabled,
      ports.authenticateScheduler,
      ports.chooseTarget,
      ports.beginObservation,
      ports.prepareObservation,
      ports.reserveObservation,
      consume,
      send,
      ports.recordObservation,
    ].map((call) => call.mock.invocationCallOrder[0]);
    expect(dispatchOrder).toEqual(
      [...dispatchOrder].sort((left, right) => (left ?? 0) - (right ?? 0))
    );
    if (kind === 'enrollment') {
      expect(ports.stampReceipt).not.toHaveBeenCalled();
    } else {
      expect(ports.stampReceipt).toHaveBeenCalledExactlyOnceWith(
        { receiptId: RESULT, batchId: BATCH, environment: 'staging' },
        budget
      );
      expect(ports.recordObservation.mock.invocationCallOrder[0]).toBeLessThan(
        ports.stampReceipt.mock.invocationCallOrder[0] ?? 0
      );
    }
    expect(consume).toHaveBeenCalledOnce();
  });

  it.each([
    'wrong shop',
    'duplicate',
    'aborted',
    'expired',
    'bad token',
    'denied',
  ] as const)('does not record or stamp %s real transport evidence', async (reason) => {
    const { clock, stop, input, consume, prepared, ports } = scenario();
    if (reason === 'denied') consume.mockReturnValue(false);
    const send = vi.fn(async () => {
      if (reason === 'aborted') stop.abort();
      if (reason === 'expired') clock.mockReturnValue(NOW + 30_000);
      if (reason === 'wrong shop')
        return shopResponse([{ ...SHOP, id: 'shop-42' }]);
      if (reason === 'duplicate') return shopResponse([SHOP, SHOP]);
      return shopResponse();
    });
    const transport = createJumiaPreflightShopsTransport(
      ACCEPTED_TICKET.scope,
      {
        ...ACCEPTED_TICKET.scope,
        accessToken: 'synthetic.token',
        tokenExpiresAt: reason === 'bad token' ? NOW : NOW + 40_000,
      },
      send
    );
    ports.prepareObservation.mockResolvedValue({
      ...prepared,
      observe: transport.observe,
    });

    await expect(
      runJumiaPreflightProofObservation(input, ports)
    ).resolves.toEqual({
      kind:
        reason === 'aborted' || reason === 'expired'
          ? 'interrupted'
          : 'unavailable',
    });

    expect(send).toHaveBeenCalledTimes(
      reason === 'denied' || reason === 'bad token' ? 0 : 1
    );
    expect(ports.recordObservation).not.toHaveBeenCalled();
    expect(ports.stampReceipt).not.toHaveBeenCalled();
  });

  it.each([
    ['null ticket', null],
    ['wrong purpose', ENROLLMENT_TICKET],
    [
      'wrong batch',
      {
        ...ACCEPTED_TICKET,
        scope: { ...ACCEPTED_TICKET.scope, batchId: RESULT },
      },
    ],
    [
      'wrong environment',
      {
        ...ACCEPTED_TICKET,
        scope: {
          ...ACCEPTED_TICKET.scope,
          environment: 'production',
          origin: 'https://vendor-api.jumia.com',
        },
      },
    ],
    ['extra ticket data', { ...ACCEPTED_TICKET, bearer: 'synthetic.token' }],
  ])('does not prepare or spend after %s', async (_label, value) => {
    const { input, ports } = scenario();
    ports.beginObservation.mockResolvedValue(value);

    await expect(
      runJumiaPreflightProofObservation(input, ports)
    ).resolves.toEqual({
      kind: 'unavailable',
    });

    expect(ports.prepareObservation).not.toHaveBeenCalled();
    expect(ports.reserveObservation).not.toHaveBeenCalled();
    expect(ports.recordObservation).not.toHaveBeenCalled();
  });

  it('does not prepare an enrollment ticket for another integration', async () => {
    const { input, ports } = scenario('enrollment');
    ports.beginObservation.mockResolvedValue({
      ...ENROLLMENT_TICKET,
      scope: { ...ENROLLMENT_TICKET.scope, integrationId: RESULT },
    });

    await expect(
      runJumiaPreflightProofObservation(input, ports)
    ).resolves.toEqual({
      kind: 'unavailable',
    });

    expect(ports.prepareObservation).not.toHaveBeenCalled();
  });

  it.each([
    ['missing', undefined, 'indeterminate'],
    ['null', null, 'unavailable'],
    ['wrapped', { data: RESULT }, 'indeterminate'],
    ['uppercase', RESULT.toUpperCase(), 'indeterminate'],
    ['newline', `${RESULT}\n`, 'indeterminate'],
    ['ticket UUID', OBSERVATION, 'indeterminate'],
  ])('never stamps on a %s record acknowledgment', async (_label, value, kind) => {
    const { input, ports } = scenario();
    ports.recordObservation.mockResolvedValue(value);

    await expect(
      runJumiaPreflightProofObservation(input, ports)
    ).resolves.toEqual({ kind });

    expect(ports.recordObservation).toHaveBeenCalledOnce();
    expect(ports.stampReceipt).not.toHaveBeenCalled();
  });

  it.each([
    ['negative', false, 'receipt-unstamped'],
    ['missing', undefined, 'indeterminate'],
    ['nonboolean', { ok: true }, 'indeterminate'],
  ])('does not replay a %s stamp acknowledgement', async (_label, value, kind) => {
    const { input, ports } = scenario();
    ports.stampReceipt.mockResolvedValue(value);

    await expect(
      runJumiaPreflightProofObservation(input, ports)
    ).resolves.toEqual({ kind });

    expect(ports.recordObservation).toHaveBeenCalledOnce();
    expect(ports.stampReceipt).toHaveBeenCalledOnce();
  });

  it.each([
    'recordObservation',
    'stampReceipt',
  ] as const)('does not replay a rejected %s write or disclose its error', async (port) => {
    const { input, ports } = scenario();
    ports[port].mockRejectedValue(new Error('private provider details'));

    await expect(
      runJumiaPreflightProofObservation(input, ports)
    ).resolves.toEqual({
      kind: 'indeterminate',
    });

    expect(ports[port]).toHaveBeenCalledOnce();
    expect(ports.stampReceipt).toHaveBeenCalledTimes(
      port === 'stampReceipt' ? 1 : 0
    );
  });
});
