import { expect, it, vi } from 'vitest';
import { proofRpcFixture } from './jumia-preflight-proof-rpc.test-fixtures';

const { integrationId, observationId, batchId, receiptId } = proofRpcFixture;
const { candidate, enrollment, proof, receipt } = proofRpcFixture;
const { budget, reply, mock, create, ports, stampWire } = proofRpcFixture;

it('denies failed Cron auth without signing or constructing a client', async () => {
  mock.auth.mockReturnValue(false);
  expect(await create()).toBeNull();
  mock.auth.mockImplementation(() => {
    throw Error('private');
  });
  expect(await create()).toBeNull();
  expect(mock.sign).not.toHaveBeenCalled();
  expect(mock.client).not.toHaveBeenCalled();
});

it('uses only the anchored candidate purpose and returns the full pinned scope', async () => {
  mock.execute.mockImplementation(async (resolve) => resolve(reply(candidate)));
  expect(
    await (await ports()).readAnchoredCandidate('staging', budget())
  ).toEqual(candidate);
  expect(mock.rpc).toHaveBeenCalledExactlyOnceWith(
    'read_jumia_preflight_proof_candidate',
    { p_environment: 'staging' }
  );
  const [[claims]] = mock.sign.mock.calls;
  expect(claims).toEqual({
    aud: 'jumia-preflight-proof',
    role: 'jumia_preflight_proof_writer',
    jumia_proof_context: 'read-anchored-candidate',
    jumia_proof_environment: 'staging',
    iat: expect.any(Number),
    exp: claims.iat + 15,
    jti: expect.stringMatching(/^[a-f0-9-]{36}$/),
  });
  expect(mock.sign.mock.calls[0]).toHaveLength(1);
  expect(mock.client).toHaveBeenCalledExactlyOnceWith(
    'synthetic-token',
    expect.any(Function)
  );
  expect(mock.retry).toHaveBeenCalledExactlyOnceWith(false);
  expect(mock.signal).toHaveBeenCalledExactlyOnceWith(expect.any(AbortSignal));
});

it.each([
  [
    enrollment,
    { kind: 'enrollment', integrationId },
    integrationId,
    'begin-enrollment',
  ],
  [proof, { kind: 'accepted-proof', batchId }, batchId, 'begin-accepted-proof'],
] as const)('pins the exact begin target in claims and request (%#)', async (ticket, target, targetId, purpose) => {
  mock.execute.mockImplementation(async (resolve) => resolve(reply(ticket)));
  const factory = await ports();
  expect(await factory.beginObservation('staging', target, budget())).toEqual(
    ticket
  );
  expect(mock.sign).toHaveBeenCalledWith({
    aud: 'jumia-preflight-proof',
    role: 'jumia_preflight_proof_writer',
    jumia_proof_context: purpose,
    jumia_proof_environment: 'staging',
    jumia_proof_target: targetId,
    iat: expect.any(Number),
    exp: expect.any(Number),
    jti: expect.stringMatching(/^[a-f0-9-]{36}$/),
  });
  expect(mock.sign.mock.calls[0]?.[0].jti).not.toContain(targetId);
  expect(mock.rpc).toHaveBeenCalledExactlyOnceWith(
    'begin_jumia_preflight_shops_observation',
    {
      p_environment: 'staging',
      p_target_id: targetId,
    }
  );
});

it.each([
  [enrollment, 'observe-enrollment'],
  [proof, 'observe-accepted-proof'],
] as const)('pins the observation UUID as the only record argument and JTI (%#)', async (ticket, purpose) => {
  mock.execute.mockImplementation(async (resolve) => resolve(reply(receiptId)));
  expect(await (await ports()).recordObservation(ticket, budget())).toBe(
    receiptId
  );
  expect(mock.sign).toHaveBeenCalledWith({
    aud: 'jumia-preflight-proof',
    role: 'jumia_preflight_proof_writer',
    jumia_proof_context: purpose,
    jumia_proof_environment: 'staging',
    iat: expect.any(Number),
    exp: expect.any(Number),
    jti: observationId,
  });
  expect(mock.rpc).toHaveBeenCalledExactlyOnceWith(
    'record_jumia_preflight_shops_observation',
    {
      p_observation_id: observationId,
    }
  );
});

it('signs a stamp using only the receipt JTI and original batch claim', async () => {
  mock.execute.mockImplementation(async (resolve) => resolve(reply(true)));
  expect(await (await ports()).stampReceipt(receipt, budget())).toBe(true);
  expect(mock.sign).toHaveBeenCalledWith({
    aud: 'jumia-preflight-proof',
    role: 'jumia_preflight_proof_writer',
    jumia_proof_context: 'stamp-receipt',
    jumia_proof_environment: 'staging',
    jumia_proof_batch: batchId,
    iat: expect.any(Number),
    exp: expect.any(Number),
    jti: receiptId,
  });
  expect(mock.rpc).toHaveBeenCalledExactlyOnceWith(
    'stamp_jumia_preflight_proof',
    {
      p_receipt_id: receiptId,
    }
  );
});

it('rejects an invalid environment, mixed target, or noncanonical UUID before signing', async () => {
  const p = await ports();
  // @ts-expect-error Invalid environment at the JS boundary.
  expect(await p.readAnchoredCandidate('dev', budget())).toBeUndefined();
  expect(
    await p.beginObservation(
      'staging',
      {
        kind: 'accepted-proof',
        batchId,
        // @ts-expect-error A target cannot have fields of both kinds.
        integrationId,
      },
      budget()
    )
  ).toBeUndefined();
  expect(
    await p.recordObservation(
      {
        ...proof,
        observationId: 'AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA',
      },
      budget()
    )
  ).toBeUndefined();
  expect(
    await p.stampReceipt({ ...receipt, receiptId: 'malformed' }, budget())
  ).toBeUndefined();
  expect(mock.sign).not.toHaveBeenCalled();
});

it('rejects a mismatched candidate or malformed begin acknowledgement', async () => {
  const p = await ports();
  mock.execute.mockImplementationOnce(async (resolve) =>
    resolve(
      reply({
        ...candidate,
        environment: 'production',
      })
    )
  );
  expect(await p.readAnchoredCandidate('staging', budget())).toBeUndefined();
  mock.execute.mockImplementationOnce(async (resolve) => resolve(reply(proof)));
  expect(
    await p.beginObservation(
      'staging',
      { kind: 'enrollment', integrationId },
      budget()
    )
  ).toBeUndefined();
});

it('preserves confirmed SQL null and false without turning a missing ack into either', async () => {
  const p = await ports();
  const target = { kind: 'enrollment', integrationId } as const;
  expect(await p.readAnchoredCandidate('staging', budget())).toBeNull();
  expect(await p.beginObservation('staging', target, budget())).toBeNull();
  expect(await p.recordObservation(proof, budget())).toBeNull();
  mock.execute.mockImplementationOnce(async (resolve) => resolve(reply(false)));
  expect(await p.stampReceipt(receipt, budget())).toBe(false);
  mock.execute.mockImplementationOnce(async (resolve) =>
    resolve({ status: 200, error: null })
  );
  expect(await p.beginObservation('staging', target, budget())).toBeUndefined();
  mock.execute.mockImplementationOnce(async (resolve) =>
    resolve(reply(observationId))
  );
  expect(await p.recordObservation(proof, budget())).toBeUndefined();
  mock.execute.mockImplementationOnce(async (resolve) =>
    resolve({ ...reply(false), error: 'sensitive' })
  );
  expect(await p.stampReceipt(receipt, budget())).toBeUndefined();
});

it('does not sign an aborted, expired, or non-current budget', async () => {
  const p = await ports();
  const halted = new AbortController();
  halted.abort();
  expect(await p.stampReceipt(receipt, budget(halted))).toBeUndefined();
  expect(
    await p.stampReceipt(receipt, { ...budget(), deadline: 0 })
  ).toBeUndefined();
  expect(
    await p.stampReceipt(receipt, {
      ...budget(),
      deadline: Number.POSITIVE_INFINITY,
    })
  ).toBeUndefined();
  expect(
    await p.stampReceipt(receipt, { ...budget(), isCurrent: () => false })
  ).toBeUndefined();
  expect(mock.sign).not.toHaveBeenCalled();
});

it('refuses dispatch when signing or client creation has invalidated the budget', async () => {
  const p = await ports();
  const signed = budget();
  mock.sign.mockImplementationOnce(() => {
    signed.isCurrent.mockReturnValue(false);
    return 'synthetic-token';
  });
  expect(await p.stampReceipt(receipt, signed)).toBeUndefined();
  expect(mock.client).not.toHaveBeenCalled();
  const constructed = budget();
  mock.client.mockImplementationOnce(() => {
    constructed.isCurrent.mockReturnValue(false);
    return { rpc: mock.rpc };
  });
  expect(await p.stampReceipt(receipt, constructed)).toBeUndefined();
  expect(mock.execute).not.toHaveBeenCalled();
});

it('fences the lazy SDK fetch even after an awaited authorization continuation', async () => {
  const p = await ports();
  let wireFetch: typeof globalThis.fetch | undefined;
  mock.client.mockImplementationOnce((_token, fetch) => {
    wireFetch = fetch;
    return { rpc: mock.rpc };
  });
  const live = budget();
  mock.execute.mockImplementationOnce(async () => {
    await Promise.resolve();
    live.isCurrent.mockReturnValue(false);
    return wireFetch?.(...stampWire);
  });
  expect(await p.stampReceipt(receipt, live)).toBeUndefined();
  expect(mock.wire).not.toHaveBeenCalled();
  expect(mock.execute).toHaveBeenCalledTimes(1);
});

it('returns an unknown acknowledgement if cancellation beats a stalled SDK', async () => {
  const p = await ports();
  const controller = new AbortController();
  mock.execute.mockReturnValueOnce(new Promise(() => {}));
  const pending = p.stampReceipt(receipt, budget(controller));
  controller.abort();
  expect(await pending).toBeUndefined();
  expect(mock.signal.mock.calls[0]?.[0].aborted).toBe(true);
});

it('rechecks the absolute deadline after the last caller gate', async () => {
  const p = await ports();
  let now = 100;
  const clock = vi.spyOn(performance, 'now').mockImplementation(() => now);
  const controller = new AbortController();
  let atWire = false;
  mock.client.mockImplementationOnce((_token, fetch) => {
    mock.execute.mockImplementationOnce(async (resolve) => {
      await Promise.resolve();
      atWire = true;
      await fetch(...stampWire);
      return resolve(reply(true));
    });
    return { rpc: mock.rpc };
  });
  try {
    expect(
      await p.stampReceipt(receipt, {
        deadline: 250,
        signal: controller.signal,
        isCurrent: () => {
          if (atWire) now = 250;
          return true;
        },
      })
    ).toBeUndefined();
    expect(mock.wire).not.toHaveBeenCalled();
  } finally {
    clock.mockRestore();
  }
});
