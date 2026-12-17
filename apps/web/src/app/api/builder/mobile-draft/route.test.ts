import './route.test-support';
import { beforeEach, expect, it, vi } from 'vitest';
import { POST } from './route';

import { f, merchantId, save } from './route.test-support';

function request(data: object) {
  return POST(
    new Request('https://example.org', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ merchantId, ...data }),
    })
  );
}
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('BACI_COPILOT_MONTHLY_CENTS', '1000');
  f.runtime.mockReturnValue({ captureMobileDraft: f.capture });
  const manifest = {
    entry: 'home.tsx',
    files: [{ path: 'home.tsx', content: 'export default ()=><h1>Old</h1>' }],
  };
  const query = {
    select: () => query,
    eq: () => query,
    single: () => ({ data: { manifest } }),
  };
  f.owner.mockResolvedValue({ supabase: { from: () => query } });
  f.current.mockResolvedValue({
    version: 8,
    baseDigest: 'hash',
    artifactId: 'id',
  });
});
it('keeps legacy stores in their editor', async () => {
  f.current.mockResolvedValue(null);
  expect(await (await request({ action: 'inspect' })).json()).toEqual({
    draft: null,
  });
});
it('checks ownership before reading the draft', async () => {
  f.owner.mockRejectedValue(Error());
  expect((await request(save)).status).toBe(403);
  expect(f.current).not.toHaveBeenCalled();
});
it('rejects stale changes', async () => {
  expect((await request({ ...save, version: 7 })).status).toBe(409);
  expect(f.save).not.toHaveBeenCalled();
});
it('previews the changed title without saving', async () => {
  f.capture.mockResolvedValue('png');
  expect(
    (await request({ action: 'preview', version: 8, title: 'New' })).status
  ).toBe(200);
  expect(f.capture.mock.calls[0][1].files[0].content).toContain('<h1>New</h1>');
  expect(f.save).not.toHaveBeenCalled();
});
it('pins changes to the inspected source', async () => {
  f.save.mockResolvedValue({ version: 9 });
  expect((await request(save)).status).toBe(200);
  expect(f.save).toHaveBeenCalledWith(
    expect.anything(),
    expect.objectContaining({
      expectedVersion: 8,
      baseDigest: 'hash',
      idempotencyKey: save.requestId,
    }),
    undefined
  );
});
it('does not allow custom saves when the preview runtime is not installed', async () => {
  f.runtime.mockReturnValue(undefined);
  f.save.mockResolvedValue({ version: 9 });
  expect((await request(save)).status).toBe(503);
  expect(f.save).not.toHaveBeenCalled();
});
it('rejects a preview when a newer revision arrives during rendering', async () => {
  f.current
    .mockResolvedValueOnce({ version: 8, artifactId: 'id' })
    .mockResolvedValueOnce({ version: 9 });
  f.capture.mockResolvedValue('stale');
  expect((await request({ action: 'preview', version: 8 })).status).toBe(409);
});
it('saves layout and stylesheet together without requiring a static title', async () => {
  const files = [
    {
      path: 'home.tsx',
      content: 'export default ()=><main><h1>{store.name}</h1></main>',
    },
    { path: 'theme.css', content: 'body{}' },
  ];
  const query = {
    select: () => query,
    eq: () => query,
    single: () => ({ data: { manifest: { entry: 'home.tsx', files } } }),
  };
  f.owner.mockResolvedValue({ supabase: { from: () => query } });
  f.save.mockResolvedValue({ version: 9 });
  expect(
    (
      await request({
        ...save,
        title: undefined,
        design: {
          layout: 'editorial',
          image: 'sun',
          note: '',
          accent: '#704622',
          placement: 'bottom',
        },
      })
    ).status
  ).toBe(200);
  const patch = f.save.mock.calls[0][1];
  expect(patch.files).toHaveLength(2);
  expect(patch.files[0].content).toContain('<h1>{store.name}</h1>');
  expect(patch.files[0].content).toContain('<svg');
  expect(patch.files[1].content).toContain('#704622');
  expect(patch.expectedVersion).toBe(8);
});
it('rejects image uploads for a non-owner before processing bytes', async () => {
  f.owner.mockRejectedValueOnce(Error());
  expect(
    (await request({ action: 'upload', target: 'custom', bytes: 'YWJj' }))
      .status
  ).toBe(403);
  expect(f.save).not.toHaveBeenCalled();
});
it('rejects native route changes before touching a draft', async () => {
  expect((await request({ ...save, page: '/checkout' })).status).toBe(400);
  expect(f.save).not.toHaveBeenCalled();
});
it('saves a new editorial layout under the same revision guard as its route table', async () => {
  const files = [
    {
      path: 'app.tsx',
      content: 'export default function Shop(){return <main>Existing</main>}',
    },
  ];
  const query = {
    select: () => query,
    eq: () => query,
    single: () => ({
      data: {
        manifest: {
          entry: 'app.tsx',
          files,
          assets: [],
          packages: [],
          routes: [{ path: '/', view: 'home' }],
          capabilities: [],
        },
      },
    }),
  };
  f.owner.mockResolvedValue({ supabase: { from: () => query } });
  f.save.mockResolvedValue({ version: 9 });
  expect(
    (await request({ ...save, page: '/pages/our-story', title: 'Our story' }))
      .status
  ).toBe(200);
  const [, patch, metadata] = f.save.mock.calls[0];
  expect(patch.expectedVersion).toBe(8);
  expect(patch.files[0].path).toEqual(metadata.entry);
  expect(patch.files[0].content).toContain('Our story');
  expect(metadata.routes).toEqual([
    { path: '/', view: 'home' },
    { path: '/pages/our-story', view: 'editorial' },
  ]);
  expect(files[0].content).toContain('Existing');
});

import sharp from 'sharp';

const run = vi.hoisted(() => vi.fn());
vi.mock('@/lib/builder-ai/copilot-providers', () => ({
  copilotProviders: () => ({ providers: [{}] }),
}));
vi.mock('@/lib/builder-ai/run-builder-ai-provider-chain', () => ({
  runBuilderAiProviderChain: run,
}));
it('authorizes template staff without invoking private owner access', async () => {
  const upload = vi.fn().mockResolvedValue({ error: null });
  const from = vi.fn(() => ({ upload }));
  f.owner.mockRejectedValue(Error('not owner'));
  f.builder.mockResolvedValue({
    context: { merchantId, supabase: { storage: { from } } },
  });
  const bytes = (
    await sharp({
      create: { width: 1, height: 1, channels: 3, background: 'red' },
    })
      .png()
      .toBuffer()
  ).toString('base64');
  expect(
    (await request({ action: 'upload', target: 'template', bytes })).status
  ).toBe(200);
  expect(f.owner).not.toHaveBeenCalled();
  expect(f.builder).toHaveBeenCalledWith(
    expect.any(Request),
    'edit',
    merchantId,
    expect.objectContaining({ authMode: 'bearer' })
  );
  expect(from).toHaveBeenCalledWith('media');
  expect(upload).toHaveBeenCalledWith(
    expect.stringContaining(`${merchantId}/builder/`),
    expect.any(Buffer),
    { contentType: 'image/webp', upsert: false }
  );
});
it('admits only a current owner revision for a private text suggestion without saving', async () => {
  const input = {
    action: 'rewrite',
    version: 8,
    title: 'Old',
    prompt: 'Shorter',
  };
  expect((await request({ ...input, version: 7 })).status).toBe(409);
  expect(run).not.toHaveBeenCalled();
  run.mockResolvedValue({
    status: 'proposed',
    operations: [
      {
        kind: 'update_component',
        componentId: 'hero',
        patch: { componentType: 'Hero', title: 'New' },
      },
    ],
  });
  const result = await request(input);
  expect(await result.json()).toMatchObject({
    config: { content: [{ props: { title: 'New' } }] },
  });
  expect(f.save).not.toHaveBeenCalled();
  run.mockResolvedValue({ status: 'refused' });
  expect((await request(input)).status).toBe(422);
});

it('rejects denied or mismatched staff requests before decoding any bytes', async () => {
  const input = { action: 'upload', target: 'template', bytes: 'YWJj' };
  f.builder
    .mockResolvedValueOnce({ response: new Response(null, { status: 403 }) })
    .mockResolvedValueOnce({ context: { merchantId: 'other' } });
  expect((await request(input)).status).toBe(403);
  expect((await request(input)).status).toBe(403);
  expect(f.owner).not.toHaveBeenCalled();
});
it('isolates Home style and headline edits from the shared product renderer', async () => {
  const original = {
    path: 'src/shop.client.tsx',
    content: 'export default function Shop(){return <main><h1>Old</h1></main>}',
  };
  const files = [{ ...original }, { path: 'src/site.css', content: 'main{}' }];
  const manifest = {
    entry: original.path,
    files,
    assets: [],
    packages: [],
    routes: [
      { path: '/', view: 'home' },
      { path: '/products/[handle]', view: 'product' },
    ],
    capabilities: [],
  };
  const query = {
    select: () => query,
    eq: () => query,
    single: () => ({ data: { manifest } }),
  };
  f.owner.mockResolvedValue({ supabase: { from: () => query } });
  f.save.mockResolvedValue({ version: 9 });
  const design = {
    layout: 'gallery',
    note: 'Home only',
    image: 'waves',
    accent: '#123456',
    placement: 'top',
  };
  expect((await request({ ...save, design })).status).toBe(200);
  expect(files[0]).toEqual(original);
  const [, patch, metadata] = f.save.mock.calls[0];
  const source = (path: string) =>
    patch.files.find((file: { path: string }) => file.path === path)?.content;
  expect(source(metadata.entry)).toContain('props.route.routeId==="home"');
  expect(source(metadata.entry)).toContain('return <Original');
  expect(source('src/baci-mobile-home.tsx')).toContain('Home only');
  expect(source('src/baci-mobile-home.tsx')).toContain('New');
  expect(
    (await (await request({ action: 'inspect' })).json()).draft
  ).toMatchObject({ title: 'New', design });
});

it('forwards enabled owner requests only to the dedicated pilot with no ambient credentials', async () => {
  vi.stubEnv('BACI_MOBILE_PREVIEW_MERCHANT_ID', merchantId);
  const fetcher = vi
    .fn()
    .mockResolvedValue(
      Response.json({ version: 9 }, { headers: { 'set-cookie': 'bad=1' } })
    );
  vi.stubGlobal('fetch', fetcher);
  f.runtime.mockReturnValue(undefined);
  const send = () =>
    POST(
      new Request('https://usebaci.com/api/builder/mobile-draft', {
        method: 'POST',
        headers: {
          authorization: 'Bearer synthetic',
          cookie: 'private=1',
          'content-type': 'application/json',
        },
        body: JSON.stringify({ merchantId, ...save }),
      })
    );
  try {
    f.owner.mockRejectedValueOnce(Error());
    expect((await send()).status).toBe(403);
    expect(fetcher).not.toHaveBeenCalled();
    const result = await send();
    expect(await result.json()).toEqual({ version: 9 });
    expect(result.headers.has('set-cookie')).toBe(false);
    expect(fetcher).toHaveBeenCalledWith(
      'https://builder-mcp.usebaci.com/api/builder/mobile-draft',
      expect.objectContaining({
        method: 'POST',
        redirect: 'error',
        headers: {
          authorization: 'Bearer synthetic',
          'content-type': 'application/json',
        },
      })
    );
    expect(f.save).not.toHaveBeenCalled();
    fetcher.mockRejectedValueOnce(Error('network'));
    expect((await send()).status).toBe(503);
    vi.stubEnv('BACI_MOBILE_PREVIEW_MERCHANT_ID', crypto.randomUUID());
    expect((await send()).status).toBe(503);
    expect(fetcher).toHaveBeenCalledTimes(2);
  } finally {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }
});

it('requires the pilot merchant and runtime scope and never relays a pilot request again', async () => {
  vi.stubEnv('BUILDER_PRIVATE_PILOT', '1');
  vi.stubEnv('BACI_MOBILE_PREVIEW_MERCHANT_ID', merchantId);
  const fetcher = vi.fn();
  vi.stubGlobal('fetch', fetcher);
  try {
    expect((await request(save)).status).toBe(503);
    f.runtime.mockReturnValue({
      captureMobileDraft: f.capture,
      assertPreviewScope: vi.fn().mockRejectedValue(Error()),
    });
    expect((await request(save)).status).toBe(403);
    vi.stubEnv('BACI_MOBILE_PREVIEW_MERCHANT_ID', crypto.randomUUID());
    expect((await request({ action: 'inspect' })).status).toBe(403);
    expect(fetcher).not.toHaveBeenCalled();
    expect(f.save).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  }
});
