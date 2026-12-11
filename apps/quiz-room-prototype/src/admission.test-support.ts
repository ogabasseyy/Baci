import { vi } from 'vitest';
import type { AdmissionBindings } from './edge-admission';

vi.mock('cloudflare:workers', () => ({
  DurableObject: class {
    constructor(
      protected ctx: unknown,
      protected env: unknown
    ) {}
  },
}));
const { CustomerAdmissionDO } = await import('./customer-admission');
const { AppCheckJtiDO } = await import('./app-check-jti');
const { DeviceCapDO } = await import('./device-cap');
const { EmailAdmissionDO } = await import('./email-admission');
const { RoomSlotDO } = await import('./room-slot');
const { SlotAllocatorDO } = await import('./slot-allocator');

class Storage {
  data = new Map<string, unknown>();
  get<T>(k: string) {
    return structuredClone(this.data.get(k)) as T | undefined;
  }
  put(k: string, v: unknown) {
    this.data.set(k, structuredClone(v));
  }
  delete(k: string) {
    this.data.delete(k);
  }
  setAlarm(time: number) {
    this.data.set('alarm', time);
  }
  deleteAll() {
    this.data.clear();
  }
  transaction<T>(fn: (tx: Storage) => Promise<T>) {
    return fn(this);
  }
  list({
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
export function runtime() {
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
