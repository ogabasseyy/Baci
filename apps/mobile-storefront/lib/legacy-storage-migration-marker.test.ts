import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { legacyStorageMigrationMarker } from './legacy-storage-migration-marker';

function createFakeMmkv() {
  const store = new Map<string, string>();
  return {
    getString: jest.fn((key: string) => store.get(key)),
    set: jest.fn((key: string, value: string) => {
      store.set(key, value);
    }),
    store,
  };
}

describe('legacyStorageMigrationMarker', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('returns true for an empty key list and false when no marker exists', () => {
    const mmkv = createFakeMmkv();

    expect(legacyStorageMigrationMarker.hasMigrated(mmkv, [])).toBe(true);
    expect(
      legacyStorageMigrationMarker.hasMigrated(mmkv, ['cart-storage'])
    ).toBe(false);
  });

  it('marks keys as migrated in sorted order and extends existing marker entries', () => {
    const mmkv = createFakeMmkv();

    legacyStorageMigrationMarker.markMigrated(mmkv, [
      'saved-storage',
      'cart-storage',
    ]);
    expect(
      legacyStorageMigrationMarker.hasMigrated(mmkv, [
        'cart-storage',
        'saved-storage',
      ])
    ).toBe(true);
    expect(
      legacyStorageMigrationMarker.hasMigrated(mmkv, [
        'cart-storage',
        'search_history',
      ])
    ).toBe(false);

    legacyStorageMigrationMarker.markMigrated(mmkv, [
      'search_history',
      'cart-storage',
    ]);
    expect(mmkv.store.get(legacyStorageMigrationMarker.key)).toBe(
      JSON.stringify(['cart-storage', 'saved-storage', 'search_history'])
    );
    expect(
      legacyStorageMigrationMarker.hasMigrated(mmkv, [
        'cart-storage',
        'saved-storage',
        'search_history',
      ])
    ).toBe(true);
  });

  it('recovers safely from malformed or non-array marker payloads', () => {
    const mmkv = createFakeMmkv();
    mmkv.store.set(legacyStorageMigrationMarker.key, '{bad-json');
    expect(
      legacyStorageMigrationMarker.hasMigrated(mmkv, ['cart-storage'])
    ).toBe(false);

    mmkv.store.set(legacyStorageMigrationMarker.key, JSON.stringify({ a: 1 }));
    expect(
      legacyStorageMigrationMarker.hasMigrated(mmkv, ['cart-storage'])
    ).toBe(false);

    legacyStorageMigrationMarker.markMigrated(mmkv, ['cart-storage']);
    expect(
      legacyStorageMigrationMarker.hasMigrated(mmkv, ['cart-storage'])
    ).toBe(true);
  });

  it('ignores non-string entries inside a marker array and no-ops markMigrated on empty keys', () => {
    const mmkv = createFakeMmkv();
    mmkv.store.set(
      legacyStorageMigrationMarker.key,
      JSON.stringify(['cart-storage', 42, null])
    );

    expect(
      legacyStorageMigrationMarker.hasMigrated(mmkv, ['cart-storage'])
    ).toBe(true);

    legacyStorageMigrationMarker.markMigrated(mmkv, []);
    expect(mmkv.set).not.toHaveBeenCalled();
  });
});
