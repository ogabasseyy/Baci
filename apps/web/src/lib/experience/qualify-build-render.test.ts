// @vitest-environment node
import type {
  ExperienceManifest,
  PublicBootstrap,
} from '@baci/shared/experience';
import { expect, it, vi } from 'vitest';
import { digestBytes } from './manifest-digest';
import { qualifyBuildRender } from './qualify-build-render';

const candidate = {
  javascript: 'export{}',
  css: '',
  digest: digestBytes('export{}\0'),
  imports: [],
  hostOrigin: 'https://shop.synthetic.test',
};
function fixture() {
  const execute = vi.fn(async () => ({
    jobId: 'synthetic-capture',
    wallMs: 1,
    output: {
      status: 'passed',
      buildDigest: candidate.digest,
      screenshot: Buffer.from('89504e470d0a1a0a', 'hex').toString('base64'),
    },
  }));
  return {
    execute,
    candidate,
    independentOutput: candidate,
    readCandidate: vi.fn(() => candidate),
    manifest: {
      format: 'baci.experience/v2',
      runtime: 'react-browser-sandbox/v1',
      sdkVersion: 'commerce-bridge/v1',
      entry: 'app.tsx',
      files: [{ path: 'app.tsx', content: 'export default()=>null' }],
      packages: [],
      assets: [],
      routes: [{ path: '/', view: 'home' }],
      capabilities: [],
    } as ExperienceManifest,
    bootstrap: {
      route: {
        epoch: 1,
        routeId: 'home',
        canonicalPath: '/',
        params: {},
        publicDataRevision: 'synthetic',
      },
      catalog: { revision: 'synthetic', products: [] },
      capabilities: [],
    } as PublicBootstrap,
    hostOrigins: [candidate.hostOrigin, 'https://builder.baci.test'],
    assets: [],
  };
}
it('qualifies both exact parent origins across all engines and widths without losing digest checks', async () => {
  const input = fixture();
  const proofs = await qualifyBuildRender(input);
  expect(proofs).toHaveLength(12);
  expect(input.readCandidate).toHaveBeenCalledTimes(12);
  expect(new Set(proofs.map((proof) => proof.hostOrigin))).toEqual(
    new Set(input.hostOrigins)
  );
  expect(
    new Set(proofs.map((proof) => `${proof.engine}/${proof.width}`)).size
  ).toBe(6);
});
it('refuses invalid screenshot bytes and stale independent output before recording proof', async () => {
  const input = fixture();
  input.execute.mockResolvedValueOnce({
    jobId: 'bad',
    wallMs: 1,
    output: {
      status: 'passed',
      buildDigest: candidate.digest,
      screenshot: Buffer.from('not a PNG').toString('base64'),
    },
  });
  await expect(qualifyBuildRender(input)).rejects.toThrow('BUILD_FAILED');
  expect(input.execute).toHaveBeenCalledOnce();
  const other = fixture();
  await expect(
    qualifyBuildRender({
      ...other,
      independentOutput: { ...candidate, hostOrigin: 'https://other.test' },
    })
  ).rejects.toThrow('BUILD_FAILED');
});
it('bounds the parent-origin matrix before dispatching work', async () => {
  const input = fixture();
  await expect(
    qualifyBuildRender({ ...input, hostOrigins: [] })
  ).rejects.toThrow('BUILD_FAILED');
  await expect(
    qualifyBuildRender({
      ...input,
      hostOrigins: [...input.hostOrigins, 'https://extra.test'],
    })
  ).rejects.toThrow('BUILD_FAILED');
  expect(input.execute).not.toHaveBeenCalled();
});

it('shares a pilot browser per origin and engine while verifying both independent width results', async () => {
  const input = fixture();
  const single = await input.execute();
  const execute = vi.fn(async () => ({
    ...single,
    output: {
      captures: [390, 1440].map((width) => ({ ...single.output, width })),
    },
  }));
  const proofs = await qualifyBuildRender({
    ...input,
    execute,
    pairWidths: true,
  });
  expect(execute).toHaveBeenCalledTimes(6);
  expect(proofs).toHaveLength(12);
  expect(input.readCandidate).toHaveBeenCalledTimes(12);
  expect(execute).toHaveBeenCalledWith(
    'capture',
    expect.objectContaining({ pairWidths: true, verificationOnly: true })
  );
});
it('rejects duplicate, missing or corrupt desktop proof in a pair', async () => {
  const input = fixture();
  const single = await input.execute();
  const mobile = { ...single.output, width: 390 };
  for (const captures of [
    [mobile],
    [mobile, mobile],
    [mobile, { ...mobile, width: 1440, engine: 'webkit' }],
    [mobile, { ...mobile, width: 1440, screenshot: '' }],
  ]) {
    const execute = async () => ({ ...single, output: { captures } });
    await expect(
      qualifyBuildRender({ ...input, execute, pairWidths: true })
    ).rejects.toThrow('BUILD_FAILED');
  }
});
it('recognizes the old single-frame runner and still executes all twelve captures', async () => {
  const f = fixture();
  const proof = await qualifyBuildRender({ ...f, pairWidths: true });
  expect(proof).toHaveLength(12);
  expect(f.execute).toHaveBeenCalledTimes(12);
  expect(f.execute).toHaveBeenNthCalledWith(
    1,
    'capture',
    expect.objectContaining({ width: 390, pairWidths: true })
  );
  expect(f.execute).toHaveBeenNthCalledWith(
    2,
    'capture',
    expect.objectContaining({ width: 1440 })
  );
  expect(f.execute).not.toHaveBeenLastCalledWith(
    'capture',
    expect.objectContaining({ pairWidths: true })
  );
  expect(f.readCandidate).toHaveBeenCalledTimes(12);
});

it('falls back only for the engine and origin returning an old single capture', async () => {
  const f = fixture();
  const single = await f.execute();
  let count = 0;
  const execute = vi.fn(async () => {
    if (++count <= 2) return single;
    return {
      ...single,
      output: {
        captures: [390, 1440].map((width) => ({ ...single.output, width })),
      },
    };
  });
  const proof = await qualifyBuildRender({ ...f, execute, pairWidths: true });
  expect(execute).toHaveBeenCalledTimes(7);
  expect(execute).toHaveBeenNthCalledWith(
    3,
    'capture',
    expect.objectContaining({ engine: 'firefox', pairWidths: true })
  );
  expect(execute).toHaveBeenNthCalledWith(
    5,
    'capture',
    expect.objectContaining({
      engine: 'chromium',
      hostOrigin: f.hostOrigins[1],
      pairWidths: true,
    })
  );
  expect(proof).toHaveLength(12);
  expect(f.readCandidate).toHaveBeenCalledTimes(12);
});
it('accepts legacy metadata only when it matches the requested capture', async () => {
  const f = fixture();
  const single = await f.execute();
  for (const extra of [
    { width: 1440 },
    { engine: 'webkit' },
    { captures: null },
  ]) {
    const execute = async () => ({
      ...single,
      output: { ...single.output, ...extra },
    });
    await expect(
      qualifyBuildRender({ ...f, execute, pairWidths: true })
    ).rejects.toThrow('BUILD_FAILED');
  }
  const execute = vi.fn(async () => ({
    ...single,
    output: { ...single.output, elapsedMs: 1 },
  }));
  expect(
    await qualifyBuildRender({ ...f, execute, pairWidths: true })
  ).toHaveLength(12);
});

it('checks twelve frames in three pilot jobs and rejects an incorrectly bound second origin', async () => {
  const f = fixture();
  const single = await f.execute();
  let wrong = false;
  const execute = vi.fn(async (_kind: string, payload: unknown) => {
    const { engine, secondHostOrigin } = payload as {
      engine: string;
      secondHostOrigin?: string;
    };
    expect(secondHostOrigin).toBe(f.hostOrigins[1]);
    return {
      ...single,
      output: {
        originPairs: f.hostOrigins.map((hostOrigin) => ({
          hostOrigin: wrong ? f.hostOrigins[0] : hostOrigin,
          captures: [390, 1440].map((width) => ({
            ...single.output,
            width,
            engine,
          })),
        })),
      },
    };
  });
  const input = { ...f, execute, pairWidths: true };
  const proofs = await qualifyBuildRender(input);
  expect(execute).toHaveBeenCalledTimes(3);
  expect(proofs).toHaveLength(12);
  expect(f.readCandidate).toHaveBeenCalledTimes(12);
  wrong = true;
  await expect(qualifyBuildRender(input)).rejects.toThrow('BUILD_FAILED');
});
