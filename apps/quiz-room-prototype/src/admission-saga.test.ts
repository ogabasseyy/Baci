import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AdmissionBindings, AdmissionInput } from './edge-admission';
import { admitEdgeCustomer } from './edge-admission';

vi.mock('cloudflare:workers', () => ({
  DurableObject: class {
    constructor(
      protected ctx: unknown,
      protected env: unknown
    ) {}
  },
}));
const { CustomerAdmissionDO } = await import('./customer-admission');
const { AppCheckJtiDO, DeviceCapDO, EmailAdmissionDO } = await import(
  './admission-claims'
);
const { RoomSlotDO, SlotAllocatorDO } = await import('./admission-slots');

class Storage {
  data = new Map<string, unknown>();
  async get<T>(k: string) {
    return structuredClone(this.data.get(k)) as T | undefined;
  }
  async put(k: string, v: unknown) {
    this.data.set(k, structuredClone(v));
  }
  async delete(k: string) {
    this.data.delete(k);
  }
  async setAlarm() {}
  async transaction<T>(fn: (tx: Storage) => Promise<T>) {
    return fn(this);
  }
  async list({
    prefix,
    startAfter,
    limit,
  }: {
    prefix: string;
    startAfter?: string;
    limit: number;
  }) {
    return new Map(
      [...this.data.entries()]
        .filter(
          ([k]) => k.startsWith(prefix) && (!startAfter || k > startAfter)
        )
        .sort()
        .slice(0, limit)
    );
  }
}
function runtime() {
  const env = {} as AdmissionBindings;
  function ns<T>(ctor: new (ctx: DurableObjectState, env: never) => T) {
    const map = new Map<string, T>();
    return {
      getByName(name: string) {
        let value = map.get(name);
        if (!value) {
          value = new ctor(
            { storage: new Storage() } as unknown as DurableObjectState,
            env as never
          );
          map.set(name, value);
        }
        return value;
      },
    };
  }
  const namespaces = {
    CUSTOMER_ADMISSION: ns(CustomerAdmissionDO),
    DEVICE_CAP: ns(DeviceCapDO),
    EMAIL_ADMISSION: ns(EmailAdmissionDO),
    APP_CHECK_JTI: ns(AppCheckJtiDO),
    ROOM_SLOT: ns(RoomSlotDO),
    SLOT_ALLOCATOR: ns(SlotAllocatorDO),
  };
  Object.assign(env, namespaces);
  return { env, ...namespaces };
}
function player(customerId: string, roomId = 'one'): AdmissionInput {
  return {
    customerId,
    roomId,
    eventId: 'event',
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
    await expect(admitEdgeCustomer(r.env, input)).rejects.toThrow(
      'lost commit'
    );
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
  it('wraps a saved scan cursor to reclaim an earlier lease after a release', async () => {
    const r = runtime();
    const allocator = r.SLOT_ALLOCATOR.getByName('event');
    // Fill more grants than the 16-entry reclamation page.
    const leases = [];
    const maximum = 17 * 32;
    for (let index = 0; index < 17; index++) {
      const roomId = String(index);
      const lease = await allocator.grant('event', roomId, maximum);
      if (!lease || lease === 'retry') throw Error('missing lease');
      const room = r.ROOM_SLOT.getByName(JSON.stringify(['event', roomId]));
      for (let i = 0; i < 32; i++)
        await room.change(String(i), 'reserve', lease);
      leases.push({ lease, room });
    }
    expect(await allocator.grant('event', 'other', maximum)).toBe('retry');
    const first = leases.sort((a, b) =>
      a.lease.leaseId.localeCompare(b.lease.leaseId)
    )[0];
    if (!first) throw Error('missing first lease');
    await first.room.change('1', 'release');
    expect(await allocator.grant('event', 'other', maximum)).toBe('retry');
    const next = await allocator.grant('event', 'other', maximum);
    expect(next).toMatchObject({ grantedCount: 1 });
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
