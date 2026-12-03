import { oxygenStagingStorageKey } from './oxygen-staging-profile';

const LEGACY_ASYNC_MIGRATION_MARKER_KEY = '__baci_legacy_async_migrated_v1';

interface MmkvMarkerStorage {
  getString(key: string): string | undefined;
  set(key: string, value: string): void;
}

function readMigratedKeySet(native: MmkvMarkerStorage): Set<string> {
  const raw = native.getString(
    oxygenStagingStorageKey(LEGACY_ASYNC_MIGRATION_MARKER_KEY)
  );
  if (!raw) return new Set();
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed)
      ? new Set(parsed.filter((k): k is string => typeof k === 'string'))
      : new Set();
  } catch {
    return new Set();
  }
}

export const legacyStorageMigrationMarker = {
  key: LEGACY_ASYNC_MIGRATION_MARKER_KEY,

  hasMigrated(native: MmkvMarkerStorage, keys: readonly string[]): boolean {
    if (keys.length === 0) return true;
    const migrated = readMigratedKeySet(native);
    return keys.every((key) => migrated.has(key));
  },

  markMigrated(native: MmkvMarkerStorage, keys: readonly string[]): void {
    if (keys.length === 0) return;
    const migrated = readMigratedKeySet(native);
    for (const key of keys) {
      migrated.add(key);
    }
    native.set(
      oxygenStagingStorageKey(LEGACY_ASYNC_MIGRATION_MARKER_KEY),
      JSON.stringify([...migrated].sort())
    );
  },
} as const;
