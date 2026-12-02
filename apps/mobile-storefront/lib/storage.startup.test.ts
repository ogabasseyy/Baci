import { afterEach, describe, expect, it, jest } from '@jest/globals';

describe('storage cold-start MMKV migration marker', () => {
  const originalNodeEnv = process.env.NODE_ENV;

  afterEach(() => {
    process.env.NODE_ENV = originalNodeEnv;
    jest.resetModules();
    jest.dontMock('react-native');
    jest.dontMock('react-native-mmkv');
  });

  it('skips the bulk AsyncStorage startup scan once the MMKV migration marker is set', async () => {
    const getMany = jest.fn();
    const multiGet = jest.fn();
    const getItem = jest.fn();
    const mmkvGetAllKeys = jest.fn(() => [
      'cart-storage',
      '__baci_legacy_async_migrated_v1',
    ]);
    const mmkvGetString = jest.fn((key: string) =>
      key === '__baci_legacy_async_migrated_v1'
        ? JSON.stringify([
            'cart-storage',
            'comparison-storage',
            'saved-storage',
            'search_history',
          ])
        : undefined
    );

    process.env.NODE_ENV = 'production';
    jest.resetModules();
    jest.doMock('@react-native-async-storage/async-storage', () => ({
      getItem,
      setItem: jest.fn(),
      removeItem: jest.fn(),
      getAllKeys: jest.fn<() => Promise<string[]>>().mockResolvedValue([]),
      getMany,
      removeMany: jest.fn(),
      multiGet,
      multiRemove: jest.fn(),
    }));
    jest.doMock('react-native', () => ({
      Platform: { OS: 'ios' },
    }));
    jest.doMock('react-native-mmkv', () => ({
      createMMKV: jest.fn(() => ({
        getAllKeys: mmkvGetAllKeys,
        getString: mmkvGetString,
        remove: jest.fn(),
        set: jest.fn(),
      })),
    }));
    jest.doMock('./logger', () => ({
      createLogger: jest.fn(() => ({
        debug: jest.fn(),
        info: jest.fn(),
        warn: jest.fn(),
        error: jest.fn(),
      })),
    }));

    const storage = jest.requireActual<typeof import('./storage')>('./storage');

    expect(storage.isStorageReady()).toBe(true);
    await storage.waitForStorageReady();
    expect(getMany).not.toHaveBeenCalled();
    expect(multiGet).not.toHaveBeenCalled();
    expect(getItem).not.toHaveBeenCalled();
    await expect(storage.asyncStorage.getAllKeys()).resolves.toEqual([
      'cart-storage',
    ]);
  });

  it('migrates an unrecorded legacy cart when the MMKV marker is only partial', async () => {
    const mmkvStore = new Map<string, string>([
      [
        '__baci_legacy_async_migrated_v1',
        JSON.stringify(['saved-storage', 'comparison-storage']),
      ],
    ]);
    const getMany = jest
      .fn<() => Promise<Record<string, string | null>>>()
      .mockResolvedValue({
        'cart-storage': '{"state":{"items":[{"id":"legacy-1"}]}}',
        'saved-storage': null,
        'comparison-storage': null,
        search_history: null,
      });
    const removeMany = jest.fn<() => Promise<void>>().mockResolvedValue();

    process.env.NODE_ENV = 'production';
    jest.resetModules();
    jest.doMock('@react-native-async-storage/async-storage', () => ({
      getItem: jest.fn(),
      setItem: jest.fn(),
      removeItem: jest.fn(),
      getAllKeys: jest.fn<() => Promise<string[]>>().mockResolvedValue([]),
      getMany,
      removeMany,
      multiGet: jest.fn(),
      multiRemove: jest.fn(),
    }));
    jest.doMock('react-native', () => ({
      Platform: { OS: 'ios' },
    }));
    jest.doMock('react-native-mmkv', () => ({
      createMMKV: jest.fn(() => ({
        getAllKeys: () => [...mmkvStore.keys()],
        getString: (key: string) => mmkvStore.get(key),
        remove: (key: string) => mmkvStore.delete(key),
        set: (key: string, value: string) => mmkvStore.set(key, value),
      })),
    }));
    jest.doMock('./logger', () => ({
      createLogger: jest.fn(() => ({
        debug: jest.fn(),
        info: jest.fn(),
        warn: jest.fn(),
        error: jest.fn(),
      })),
    }));

    const storage = jest.requireActual<typeof import('./storage')>('./storage');
    await storage.waitForStorageReady();

    expect(getMany).toHaveBeenCalledTimes(1);
    expect(mmkvStore.get('cart-storage')).toBe(
      '{"state":{"items":[{"id":"legacy-1"}]}}'
    );
    expect(removeMany).toHaveBeenCalledWith(['cart-storage']);
    expect(mmkvStore.get('__baci_legacy_async_migrated_v1')).toBe(
      JSON.stringify([
        'cart-storage',
        'comparison-storage',
        'saved-storage',
        'search_history',
      ])
    );
  });

  it('does not write the migration marker when removing legacy keys fails so next boot retries', async () => {
    const mmkvStore = new Map<string, string>();
    const getMany = jest
      .fn<() => Promise<Record<string, string | null>>>()
      .mockResolvedValue({
        'cart-storage': '{"state":{"items":[{"id":"legacy-2"}]}}',
        'saved-storage': null,
        'comparison-storage': null,
        search_history: null,
      });
    const removeMany = jest
      .fn<() => Promise<void>>()
      .mockRejectedValue(new Error('SQLite busy'));

    process.env.NODE_ENV = 'production';
    jest.resetModules();
    jest.doMock('@react-native-async-storage/async-storage', () => ({
      getItem: jest.fn(),
      setItem: jest.fn(),
      removeItem: jest.fn(),
      getAllKeys: jest.fn<() => Promise<string[]>>().mockResolvedValue([]),
      getMany,
      removeMany,
      multiGet: jest.fn(),
      multiRemove: jest.fn(),
    }));
    jest.doMock('react-native', () => ({
      Platform: { OS: 'ios' },
    }));
    jest.doMock('react-native-mmkv', () => ({
      createMMKV: jest.fn(() => ({
        getAllKeys: () => [...mmkvStore.keys()],
        getString: (key: string) => mmkvStore.get(key),
        remove: (key: string) => mmkvStore.delete(key),
        set: (key: string, value: string) => mmkvStore.set(key, value),
      })),
    }));
    jest.doMock('./logger', () => ({
      createLogger: jest.fn(() => ({
        debug: jest.fn(),
        info: jest.fn(),
        warn: jest.fn(),
        error: jest.fn(),
      })),
    }));

    const storage = jest.requireActual<typeof import('./storage')>('./storage');
    await storage.waitForStorageReady();

    expect(storage.isStorageReady()).toBe(true);
    expect(mmkvStore.has('__baci_legacy_async_migrated_v1')).toBe(false);
  });
});
