// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest';
import { startPilot } from './service';

const state = vi.hoisted(() => ({
  events: [] as string[],
  read: vi.fn(),
  listen: vi.fn(),
  ready: vi.fn(async () => undefined),
  next: vi.fn(async () => ({ close: () => state.events.push('next') })),
  originCredential: `BACI_BUILDER_OUTPUT_ORIGIN_KEY=${'A'.repeat(43)}\n`,
}));
vi.mock('./private-config-file', () => ({ readPrivateAuthConfig: state.read }));
vi.mock('./private-directory', () => ({ assertPrivateDirectory: vi.fn() }));
vi.mock('node:fs/promises', async (importOriginal) => ({
  ...(await importOriginal<typeof import('node:fs/promises')>()),
  readFile: vi.fn(async (path: string) =>
    path.endsWith('/origin.env') ? state.originCredential : 'synthetic CA'
  ),
}));
vi.mock('./production-config', () => ({
  parseProductionAuthConfig: (input: unknown) => input,
}));
vi.mock('./auth-service', () => ({
  openPilotAuth: async () => ({
    authRuntime: {},
    close: () => state.events.push('auth'),
  }),
}));
vi.mock('./runtime/ports', () => ({
  createBuilderPilotRuntimePorts: () => ({
    close: () => state.events.push('runner'),
  }),
}));
vi.mock('../../src/lib/builder-gateway/pilot', () => ({
  createBuilderPilotGateway: () => ({ createMcpDependencies: () => ({}) }),
}));
vi.mock('../../src/lib/experience/production-pilot', () => ({
  createProductionExperiencePilot: (settings: unknown) => ({
    settings,
    dispose: () => state.events.push('dispose'),
  }),
}));
vi.mock(
  '../../src/lib/experience/install-production-experience-pilot-preview',
  () => ({
    installProductionExperiencePilotPreview: () => () =>
      state.events.push('uninstall'),
  })
);
vi.mock('./next-service', () => ({
  openPilotNext: state.next,
}));
vi.mock('../../builder-mcp-server/pilot-http', () => ({
  createBuilderPilotMcpHttpHandler: () => ({}),
}));
vi.mock('./listeners', () => ({ listenPilot: state.listen }));
vi.mock('./worker-readiness', () => ({ waitForPilotWorkers: state.ready }));
afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetAllMocks();
  state.events.length = 0;
});
function configure() {
  state.originCredential = `BACI_BUILDER_OUTPUT_ORIGIN_KEY=${'A'.repeat(43)}\n`;
  const supabase = {
    url: 'https://synthetic.supabase.co',
    anonKey: 'sb_publishable_synthetic',
  };
  vi.stubEnv('CREDENTIALS_DIRECTORY', '/run/credentials/test');
  vi.stubEnv('NODE_ENV', 'production');
  vi.stubEnv('BUILDER_PRIVATE_PILOT', '1');
  vi.stubEnv('NEXT_PUBLIC_ROOT_DOMAIN', 'builder-mcp.usebaci.com');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', supabase.url);
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', supabase.anonKey);
  const key = (n: number) => Buffer.alloc(32, n).toString('base64url');
  state.read
    .mockResolvedValueOnce({
      supabase,
      pilot: { actorUserId: 'owner', merchantId: 'store' },
    })
    .mockResolvedValueOnce({
      runner: {
        endpoint: 'https://runner.example.test/v1/execute',
        key: key(1),
        toolchainDigest: 'a'.repeat(64),
      },
      buildKey: key(2),
      verifierKey: key(3),
      verifierPort: 18796,
    });
}
it('rejects a noncanonical output key before opening pilot dependencies', async () => {
  configure();
  state.originCredential = `BACI_BUILDER_OUTPUT_ORIGIN_KEY=${'A'.repeat(42)}B\n`;
  await expect(startPilot()).rejects.toThrow('INVALID_ORIGIN_CREDENTIAL');
  expect(state.listen).not.toHaveBeenCalled();
});
it('stays off by default and rejects a mismatched project before opening listeners', async () => {
  vi.stubEnv('BUILDER_PRIVATE_PILOT', '');
  await expect(startPilot()).rejects.toThrow('PILOT_DISABLED');
  expect(state.read).not.toHaveBeenCalled();
  configure();
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://other.supabase.co');
  await expect(startPilot()).rejects.toThrow('PILOT_PROJECT_MISMATCH');
  expect(state.listen).not.toHaveBeenCalled();
});
it('pins private preview to one owner and drains listeners before releasing its dependencies', async () => {
  configure();
  state.listen.mockResolvedValue(() => state.events.push('listen'));
  const close = await startPilot();
  expect(state.ready).toHaveBeenCalledExactlyOnceWith({
    runnerEndpoint: 'https://runner.example.test/v1/execute',
    verifierPort: 18796,
  });
  expect(state.ready).toHaveBeenCalledBefore(state.listen);
  expect(state.listen.mock.calls[0][0].pilot.settings).toMatchObject({
    ownerId: 'owner',
    merchantId: 'store',
    hostOrigin: 'https://builder-mcp.usebaci.com',
    executionOrigin: 'https://baci-builder-output.ogabassey-ai.workers.dev',
  });
  await close();
  expect(state.events).toEqual([
    'listen',
    'next',
    'uninstall',
    'dispose',
    'runner',
    'auth',
  ]);
});
it('keeps public listeners closed when a worker never becomes ready', async () => {
  configure();
  state.ready.mockRejectedValueOnce(Error('WORKER_NOT_READY'));
  await expect(startPilot()).rejects.toThrow('PILOT_START_FAILED');
  expect(state.listen).not.toHaveBeenCalled();
  expect(state.next).not.toHaveBeenCalled();
  expect(state.events).toEqual(['uninstall', 'dispose', 'runner', 'auth']);
});
it('uninstalls the preview and closes the broker on failed startup', async () => {
  configure();
  state.listen.mockRejectedValue(Error('private detail'));
  await expect(startPilot()).rejects.toThrow('PILOT_START_FAILED');
  expect(state.events).toEqual([
    'next',
    'uninstall',
    'dispose',
    'runner',
    'auth',
  ]);
});
