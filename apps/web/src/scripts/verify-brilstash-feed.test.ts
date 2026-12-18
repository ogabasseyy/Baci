import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  rpc: vi.fn(),
  readInput: vi.fn(),
  verifyFeed: vi.fn(),
}));
vi.mock('../lib/brilstash/cli-client', () => ({
  createBrilStashToolClient: async () => ({ rpc: mocks.rpc }),
}));
vi.mock('../lib/brilstash/cli-input', () => ({
  readBrilStashCliInput: mocks.readInput,
}));
vi.mock('../lib/brilstash/verify-feed', () => ({
  verifyBrilStashFeed: mocks.verifyFeed,
}));

const script = fileURLToPath(
  new URL('./verify-brilstash-feed.ts', import.meta.url)
);
const input = {
  installationId: '30000000-0000-4000-8000-000000000001',
  expectedGenerationId: '70000000-0000-4000-8000-000000000001',
  expectedPayloadDigest: 'a'.repeat(64),
};
const bearer = 'synthetic'.repeat(5);

it('reports a generic probe failure without emitting a receipt', () => {
  const dir = mkdtempSync(join(tmpdir(), 'brilstash-verify-'));
  try {
    const inputPath = join(dir, 'probe.json');
    writeFileSync(inputPath, JSON.stringify(input));
    const result = spawnSync(
      process.execPath,
      ['--import', 'tsx', script, inputPath, '--apply'],
      {
        encoding: 'utf8',
        timeout: 20000,
        env: {
          PATH: process.env.PATH,
          BRILSTASH_FEED_HOST: 'invalid..example',
          BRILSTASH_FEED_BEARER: bearer,
        },
      }
    );
    expect(result.status).toBe(1);
    expect(result.stdout).toBe('');
    expect(result.stderr.trim()).toBe(
      'BrilStash feed verification failed (configuration)'
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 25000);

describe('BrilStash verification installation price', () => {
  const host = 'feed.example.invalid';
  const originalExitCode = process.exitCode;

  beforeEach(() => {
    vi.resetModules();
    vi.resetAllMocks();
    vi.stubEnv('BRILSTASH_FEED_HOST', host);
    vi.stubEnv('BRILSTASH_FEED_BEARER', bearer);
    mocks.readInput.mockResolvedValue({ input, apply: false });
    mocks.rpc.mockResolvedValue({
      data: { handoffMinPrice: 250000 },
      error: null,
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    process.exitCode = originalExitCode;
  });

  it('looks up the installation and uses its price in the exact probe URL', async () => {
    const url = new URL(
      `https://${host}/partners/yield/brilpay/products?page=1&limit=100&min_price=250000`
    );
    const receipt = { feedUrl: url.href };
    mocks.verifyFeed.mockResolvedValue(receipt);
    const stdout = vi.spyOn(process.stdout, 'write').mockReturnValue(true);

    await import('./verify-brilstash-feed');
    await vi.waitFor(() =>
      expect(stdout).toHaveBeenCalledWith(`${JSON.stringify(receipt)}\n`)
    );

    expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith(
      'inspect_brilstash_installation',
      {
        p_installation_id: input.installationId,
      }
    );
    expect(mocks.verifyFeed).toHaveBeenCalledExactlyOnceWith(
      url,
      bearer,
      expect.any(Object)
    );
    const deps = mocks.verifyFeed.mock.calls[0][2];
    mocks.rpc.mockResolvedValueOnce({
      data: { payload: ['fixture'] },
      error: null,
    });
    await expect(deps.readApprovedPayload()).resolves.toEqual(['fixture']);
    expect(mocks.rpc).toHaveBeenLastCalledWith('inspect_brilstash_candidate', {
      p_installation_id: input.installationId,
      p_candidate_id: input.expectedGenerationId,
    });
  });

  it.each([
    ['lookup failure', 'BrilStash handoff price unavailable'],
    ['price mismatch', 'BrilStash handoff requires minPrice=250000'],
  ])('fails before fetching on %s', async (failure, message) => {
    if (failure === 'lookup failure') {
      mocks.rpc.mockResolvedValue({ data: null, error: { message: bearer } });
    } else {
      mocks.readInput.mockResolvedValue({
        input: { ...input, minPrice: 0 },
        apply: false,
      });
    }
    const stderr = vi.spyOn(process.stderr, 'write').mockReturnValue(true);

    await import('./verify-brilstash-feed');
    await vi.waitFor(() => expect(stderr).toHaveBeenCalledWith(`${message}\n`));

    expect(process.exitCode).toBe(1);
    expect(mocks.rpc).toHaveBeenCalledOnce();
    expect(mocks.verifyFeed).not.toHaveBeenCalled();
  });

  it('reports the probe stage without disclosing details from the verifier', async () => {
    mocks.verifyFeed.mockRejectedValue(new Error(bearer));
    const stderr = vi.spyOn(process.stderr, 'write').mockReturnValue(true);

    await import('./verify-brilstash-feed');
    await vi.waitFor(() =>
      expect(stderr).toHaveBeenCalledWith(
        'BrilStash feed verification failed (live feed and serving-state check)\n'
      )
    );

    expect(process.exitCode).toBe(1);
  });
});
