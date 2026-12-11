import { afterEach, beforeEach, vi } from 'vitest';
import {
  type ChunkLoadRecoveryRuntime,
  resetChunkLoadRecoveryStateForTests,
} from './chunk-load-recovery';

export const NEXT_DEPLOYMENT_ID_GLOBAL = 'NEXT_DEPLOYMENT_ID';

export function createRuntime(
  overrides: Partial<ChunkLoadRecoveryRuntime> = {}
) {
  const storage = new Map<string, string>();
  const runtime: ChunkLoadRecoveryRuntime = {
    getDeploymentId: () => 'deploy-1',
    getPathname: () => '/checkout',
    getSessionStorage: () => ({
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => {
        storage.set(key, value);
      },
    }),
    reload: vi.fn(),
    sendTelemetry: vi.fn(),
    ...overrides,
  };
  return { runtime, storage };
}

export function stubWindowLocation() {
  const reload = vi.fn();
  vi.spyOn(window, 'location', 'get').mockReturnValue({
    ...window.location,
    pathname: '/checkout',
    reload,
  } as unknown as Location);
  return reload;
}

export function installChunkRecoveryTestHooks() {
  beforeEach(() => {
    resetChunkLoadRecoveryStateForTests();
  });

  afterEach(() => {
    Reflect.deleteProperty(globalThis, NEXT_DEPLOYMENT_ID_GLOBAL);
    delete document.documentElement.dataset.dplId;
    document.head.innerHTML = '';
    window.name = '';
    window.sessionStorage.clear();
    vi.restoreAllMocks();
  });
}
