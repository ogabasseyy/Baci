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
});
