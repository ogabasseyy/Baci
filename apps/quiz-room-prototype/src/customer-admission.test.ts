import { afterEach, describe, expect, it, vi } from 'vitest';
import { runtime } from './admission.test-support';
import type { AdmissionInput } from './edge-admission';
import { admitEdgeCustomer } from './edge-admission';

function player(customerId: string, roomId = 'one'): AdmissionInput {
  return {
    customerId,
    roomId,
    eventId: 'event',
    eventEndsAtMs: Date.now() + 500_000,
    emailHash: customerId,
    deviceHash: customerId,
    jti: customerId,
    jtiExpiresAtMs: Date.now() + 500_000,
    maxEntrants: 2,
    deviceCap: 1,
  };
}
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});
describe('durable admission saga', () => {
  it('admits two players in the same room, rejects a third and recovers a lost response', async () => {
    const { env } = runtime();
    const first = await admitEdgeCustomer(env, player('a'));
    expect(first).toMatchObject({ reused: false });
    expect(await admitEdgeCustomer(env, player('a'))).toEqual({
      ...first,
      reused: true,
    });
    await admitEdgeCustomer(env, player('b'));
    await expect(
      admitEdgeCustomer(env, player('c', 'two'))
    ).rejects.toMatchObject({ code: 'QUIZ_EVENT_FULL' });
    await expect(
      admitEdgeCustomer(env, { ...player('a'), deviceHash: 'other' })
    ).rejects.toMatchObject({ code: 'QUIZ_DEVICE_MISMATCH' });
  });
  it('keeps the original email claim after an admitted player changes their verified email', async () => {
    const { env } = runtime();
    const playerA = player('a');
    await admitEdgeCustomer(env, playerA);
    await expect(
      admitEdgeCustomer(env, { ...playerA, emailHash: 'changed-email' })
    ).rejects.toMatchObject({
      code: 'QUIZ_ADMISSION_EMAIL_CHANGED',
      status: 409,
    });
    await expect(
      admitEdgeCustomer(env, { ...player('b'), emailHash: playerA.emailHash })
    ).rejects.toMatchObject({ code: 'QUIZ_EMAIL_CLAIMED', status: 409 });
  });

  it.each([
    ['emailHash', 'QUIZ_EMAIL_CLAIMED'],
    ['deviceHash', 'QUIZ_DEVICE_CAP'],
  ] as const)('releases only the refused reservation after %s reaches capacity', async (field, code) => {
    const { env } = runtime();
    const owner = player('owner');
    const first = await admitEdgeCustomer(env, owner);
    const fresh = player('fresh');
    await expect(
      admitEdgeCustomer(env, { ...fresh, [field]: owner[field] })
    ).rejects.toMatchObject({ code, status: 409 });

    await expect(
      admitEdgeCustomer(env, { ...fresh, jti: 'fresh-retry' })
    ).resolves.toMatchObject({ reused: false });
    await expect(admitEdgeCustomer(env, owner)).resolves.toEqual({
      ...first,
      reused: true,
    });
  });

  it('fences an offline room before spending its unused capacity elsewhere', async () => {
    const { env, ROOM_SLOT, SLOT_ALLOCATOR } = runtime();
    const old = await SLOT_ALLOCATOR.getByName('event').grant(
      'event',
      'one',
      2
    );
    if (!old || old === 'retry') throw Error('missing lease');
    await admitEdgeCustomer(env, player('a', 'two'));
    const stale = ROOM_SLOT.getByName(JSON.stringify(['event', 'one']));
    expect(await stale.change('stale', 'reserve', old)).toBe('needs-lease');
    await admitEdgeCustomer(env, player('b', 'two'));
    await expect(
      admitEdgeCustomer(env, player('c', 'one'))
    ).rejects.toMatchObject({ status: 409 });
  });
  it.each([
    'email',
    'device',
    'slot',
  ] as const)('recovers interrupted %s writes and fences a racing abandonment', async (stage) => {
    vi.useFakeTimers();
    const runtimeEnv = runtime();
    const input = player('a');
    const customer = runtimeEnv.CUSTOMER_ADMISSION.getByName(
      JSON.stringify(['event', 'a'])
    );
    const target =
      stage === 'slot'
        ? runtimeEnv.ROOM_SLOT.getByName(JSON.stringify(['event', 'one']))
        : (stage === 'email'
            ? runtimeEnv.EMAIL_ADMISSION
            : runtimeEnv.DEVICE_CAP
          ).getByName(JSON.stringify(['event', 'a']));
    const observed: { change: (...args: never[]) => Promise<unknown> } = target;
    const original = observed.change.bind(target);
    const spy = vi
      .spyOn(observed, 'change')
      .mockImplementation(async (...args) => {
        const result = await original(...args);
        if (result === 'pending') throw Error('lost reply');
        return result;
      });
    await expect(admitEdgeCustomer(runtimeEnv.env, input)).rejects.toThrow(
      'lost reply'
    );
    spy.mockRestore();
    await expect(
      admitEdgeCustomer(runtimeEnv.env, { ...input, deviceHash: 'other' })
    ).rejects.toMatchObject({ code: 'QUIZ_DEVICE_MISMATCH' });
    vi.advanceTimersByTime(70_000);
    const [admitted] = await Promise.all([
      admitEdgeCustomer(runtimeEnv.env, input),
      customer.alarm(),
    ]);
    expect(await admitEdgeCustomer(runtimeEnv.env, input)).toEqual(admitted);
    await expect(
      admitEdgeCustomer(runtimeEnv.env, { ...player('b'), emailHash: 'a' })
    ).rejects.toMatchObject({ code: 'QUIZ_EMAIL_CLAIMED' });
  });
  it('releases partial reservations on abandonment before another player claims them', async () => {
    vi.useFakeTimers();
    const runtimeEnv = runtime();
    const room = runtimeEnv.ROOM_SLOT.getByName(
      JSON.stringify(['event', 'one'])
    );
    vi.spyOn(room, 'change').mockRejectedValueOnce(
      new Error('room unreachable')
    );
    const input = player('a');
    await expect(admitEdgeCustomer(runtimeEnv.env, input)).rejects.toThrow(
      'room unreachable'
    );
    vi.advanceTimersByTime(70_000);
    await runtimeEnv.CUSTOMER_ADMISSION.getByName(
      JSON.stringify(['event', 'a'])
    ).alarm();
    await expect(
      admitEdgeCustomer(runtimeEnv.env, {
        ...player('b'),
        emailHash: 'a',
        deviceHash: 'a',
      })
    ).resolves.toHaveProperty('admissionId');
  });
  it.each([
    'email',
    'device',
    'slot',
  ] as const)('completes the durable decision after losing the %s commit reply', async (stage) => {
    const r = runtime();
    const input = player('a');
    const key = JSON.stringify(['event', stage === 'slot' ? 'one' : 'a']);
    const target =
      stage === 'slot'
        ? r.ROOM_SLOT.getByName(key)
        : (stage === 'email' ? r.EMAIL_ADMISSION : r.DEVICE_CAP).getByName(key);
    const observed: { change: (...args: never[]) => Promise<unknown> } = target;
    const original = observed.change.bind(target);
    const spy = vi
      .spyOn(observed, 'change')
      .mockImplementation(async (...args) => {
        const result = await original(...args);
        if (args[1] === 'commit') throw Error('lost commit');
        return result;
      });
    await expect(admitEdgeCustomer(r.env, input)).rejects.toMatchObject({
      code: 'QUIZ_ADMISSION_COMMIT_PENDING',
      status: 503,
    });
    spy.mockRestore();
    await expect(
      admitEdgeCustomer(r.env, { ...input, deviceHash: 'new' })
    ).rejects.toMatchObject({ code: 'QUIZ_DEVICE_MISMATCH' });
    await r.CUSTOMER_ADMISSION.getByName(
      JSON.stringify(['event', 'a'])
    ).alarm();
    await expect(admitEdgeCustomer(r.env, input)).resolves.toHaveProperty(
      'admissionId'
    );
    await expect(
      admitEdgeCustomer(r.env, { ...player('b'), deviceHash: 'a' })
    ).rejects.toMatchObject({ code: 'QUIZ_DEVICE_CAP' });
  });
  it('rejects replay for a different customer and permits a fresh token', async () => {
    const { env } = runtime();
    await admitEdgeCustomer(env, player('a'));
    await expect(
      admitEdgeCustomer(env, { ...player('b'), jti: 'a' })
    ).rejects.toMatchObject({ status: 401 });
    await expect(admitEdgeCustomer(env, player('b'))).resolves.toHaveProperty(
      'admissionId'
    );
  });
});

it('backs off ambiguous commits and stops automatic claims at the event end without releasing', async () => {
  vi.useFakeTimers();
  const { env, EMAIL_ADMISSION, CUSTOMER_ADMISSION } = runtime();
  const started = Date.now();
  const input = { ...player('a'), eventEndsAtMs: started + 240_000 };
  const key = JSON.stringify(['event', 'a']);
  const customer = CUSTOMER_ADMISSION.getByName(key);
  const storage = (
    customer as unknown as {
      ctx: { storage: { setAlarm(at: number): Promise<void> } };
    }
  ).ctx.storage;
  const schedule = vi.spyOn(storage, 'setAlarm');
  const email = EMAIL_ADMISSION.getByName(key);
  const change = email.change.bind(email);
  const outage = vi
    .spyOn(email, 'change')
    .mockImplementation(async (...args) => {
      const result = await change(...args);
      if (args[1] === 'commit') throw new Error('reply lost');
      return result;
    });
  await expect(admitEdgeCustomer(env, input)).rejects.toMatchObject({
    status: 503,
  });
  expect(schedule).toHaveBeenLastCalledWith(started + 60_000);
  vi.advanceTimersByTime(60_000);
  await expect(customer.alarm()).resolves.toBeUndefined();
  expect(schedule).toHaveBeenLastCalledWith(started + 120_000);
  vi.advanceTimersByTime(60_000);
  await expect(customer.alarm()).resolves.toBeUndefined();
  expect(schedule).toHaveBeenCalledTimes(2);
  expect(outage.mock.calls.filter((args) => args[1] === 'commit')).toHaveLength(
    3
  );
  vi.advanceTimersByTime(120_000);
  await expect(customer.alarm()).resolves.toBeUndefined();
  expect(outage.mock.calls.filter((args) => args[1] === 'commit')).toHaveLength(
    3
  );
  expect(outage.mock.calls.some((args) => args[1] === 'release')).toBe(false);
  await expect(email.change('another-owner', 'reserve', 1)).resolves.toBe(
    'full'
  );
});
