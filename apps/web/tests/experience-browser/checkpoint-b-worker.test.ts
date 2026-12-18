// @vitest-environment node
import { EventEmitter } from 'node:events';
import { beforeEach, expect, it, vi } from 'vitest';

const f = vi.hoisted(() => ({
  createServer: vi.fn(),
  close: vi.fn(),
  launch: vi.fn(),
}));
vi.mock('node:http', () => ({ createServer: f.createServer }));
vi.mock('playwright-core', () => ({
  chromium: { launch: f.launch },
  firefox: { launch: f.launch },
  webkit: { launch: f.launch },
  selectors: { register: vi.fn() },
}));
vi.mock('../../tools/experience-runner/preview-gateway', () => ({
  startPreviewGateway: async () => ({
    close: f.close,
    origin: 'http://127.0.0.1:4101',
  }),
}));

import { runCheckpointB } from './checkpoint-b-worker';
import { workerInput } from './checkpoint-b-worker.test-support';

beforeEach(() => {
  vi.clearAllMocks();
  f.close.mockResolvedValue(undefined);
});
it('rejects a failed host bind and closes the already-open private gateway', async () => {
  const error = Object.assign(Error('synthetic occupied port'), {
    code: 'EADDRINUSE',
  });
  const host = new EventEmitter();
  let protectedBeforeListen = false;
  f.createServer.mockReturnValue(
    Object.assign(host, {
      listen: () => {
        protectedBeforeListen = host.listenerCount('error') > 0;
        host.emit('error', error);
      },
    })
  );
  await expect(runCheckpointB(workerInput())).rejects.toBe(error);
  expect(protectedBeforeListen).toBe(true);
  expect(f.close).toHaveBeenCalledTimes(1);
  expect(f.launch).not.toHaveBeenCalled();
});

it('reports the bounded action phase when a post-ready browser action fails', async () => {
  const server = Object.assign(new EventEmitter(), {
    listen: (_port: number, _host: string, callback: () => void) => callback(),
    closeAllConnections: vi.fn(),
    close: (callback: () => void) => callback(),
  });
  f.createServer.mockReturnValue(server);

  const locator = {
    click: vi.fn(async () => {
      throw Error('synthetic cart click failure');
    }),
    waitFor: vi.fn(async () => {}),
    count: vi.fn(async () => 0),
    first: vi.fn(() => locator),
    nth: vi.fn(() => locator),
    filter: vi.fn(() => locator),
    getAttribute: vi.fn(async () => 'allow-scripts'),
  };
  const frame = {
    getByRole: vi.fn(() => locator),
    locator: vi.fn(() => locator),
  };
  const page = {
    setDefaultTimeout: vi.fn(),
    on: vi.fn(),
    goto: vi.fn(async () => {}),
    frameLocator: vi.fn(() => frame),
    locator: vi.fn(() => locator),
    getByRole: vi.fn(() => locator),
  };
  const browser = {
    newContext: async () => ({ newPage: async () => page }),
    close: vi.fn(async () => {}),
  };
  f.launch.mockResolvedValue(browser);
  const output = vi
    .spyOn(process.stderr, 'write')
    .mockImplementation(() => true);

  await expect(runCheckpointB(workerInput())).rejects.toThrow(
    'synthetic cart click failure'
  );

  const phases = output.mock.calls
    .map(([message]) => String(message))
    .filter((message) => message.startsWith('QUALIFICATION_PHASE '));
  expect(phases).toEqual([
    'QUALIFICATION_PHASE start\n',
    'QUALIFICATION_PHASE browser-launch\n',
    'QUALIFICATION_PHASE browser-launched\n',
    'QUALIFICATION_PHASE page-goto\n',
    'QUALIFICATION_PHASE page-loaded\n',
    'QUALIFICATION_PHASE frame-ready\n',
    'QUALIFICATION_PHASE cart-add\n',
    'QUALIFICATION_PHASE browser-close\n',
    'QUALIFICATION_PHASE browser-closed\n',
    'QUALIFICATION_PHASE host-closed\n',
    'QUALIFICATION_PHASE gateway-closed\n',
  ]);
  output.mockRestore();
  expect(browser.close).toHaveBeenCalledOnce();
  expect(f.close).toHaveBeenCalledOnce();
});

it.each([
  [true, 'https://preview.example.org', 15_000],
  [false, 'https://preview.example.org', undefined],
  [true, 'http://127.0.0.1:4100', undefined],
] as const)('bounds initial navigation for verificationOnly=%s at %s', async (verificationOnly, hostOrigin, timeout) => {
  f.createServer.mockReturnValue(
    Object.assign(new EventEmitter(), {
      listen: (_port: number, _host: string, callback: () => void) =>
        callback(),
      closeAllConnections: vi.fn(),
      close: (callback: () => void) => callback(),
    })
  );
  const waitFor = vi.fn().mockRejectedValue(Error('synthetic heading failure'));
  const page = {
    setDefaultTimeout: vi.fn(),
    on: vi.fn(),
    goto: vi.fn().mockResolvedValue(undefined),
    frameLocator: vi.fn(() => ({
      getByRole: () => ({ first: () => ({ waitFor }) }),
    })),
  };
  const browser = {
    newContext: async () => ({ route: vi.fn(), newPage: async () => page }),
    close: vi.fn(async () => {}),
  };
  f.launch.mockResolvedValue(browser);
  await expect(
    runCheckpointB({
      ...workerInput(),
      engine: 'firefox',
      verificationOnly,
      hostOrigin,
    })
  ).rejects.toThrow('synthetic heading failure');
  expect(page.setDefaultTimeout).toHaveBeenCalledWith(6000);
  expect(page.frameLocator).toHaveBeenCalledWith('iframe');
  expect(page.goto.mock.calls[0]?.[0]).toBe(hostOrigin);
  expect(page.goto.mock.calls[0]?.[1]?.timeout).toBe(timeout);
  const remaining = waitFor.mock.calls[0]?.[0]?.timeout;
  if (timeout) {
    expect(remaining).toBeGreaterThan(0);
    expect(remaining).toBeLessThanOrEqual(timeout);
  } else {
    expect(remaining).toBeUndefined();
  }
  expect(browser.close).toHaveBeenCalledOnce();
  expect(f.close).toHaveBeenCalledOnce();
});

it.each([
  [true, false],
  [false, false],
  [true, true],
])('checks HTML image decoding (%s) across paired origins (%s)', async (decodes, paired) => {
  f.createServer.mockReturnValue(
    Object.assign(new EventEmitter(), {
      listen: (_port: number, _host: string, callback: () => void) =>
        callback(),
      closeAllConnections: vi.fn(),
      close: (callback: () => void) => callback(),
    })
  );
  const decode = vi.fn(async () => {
    if (!decodes) throw Error('Invalid image');
  });
  const image = {
    evaluate: (fn: (el: unknown) => unknown) =>
      fn({ decode, naturalWidth: 240 }),
  };
  const svg = {
    evaluate: (fn: (el: unknown) => unknown) => fn({ role: 'img' }),
  };
  const frame = {
    getByRole: (role: string) => ({
      first: () => ({ waitFor: async () => {} }),
      all: async () => (role === 'img' ? [svg, image] : []),
    }),
    locator: (selector: string) => ({
      evaluate: async () => {},
      all: async () => (selector === 'img' ? [image] : []),
    }),
  };
  const page = {
    setDefaultTimeout: vi.fn(),
    on: vi.fn(),
    goto: vi.fn(),
    frameLocator: () => frame,
    getByRole: () => ({ getByRole: () => ({ all: async () => [] }) }),
    screenshot: async () => Buffer.from('image'),
  };
  const closeContext = vi.fn();
  const newContext = vi.fn(async () => ({
    route: vi.fn(),
    newPage: async () => page,
    close: closeContext,
  }));
  f.launch.mockResolvedValue({ newContext, close: vi.fn() });
  const run = runCheckpointB({
    ...workerInput(),
    ...(paired
      ? {
          hostOrigin: 'https://shop.example.com',
          secondHostOrigin: 'https://preview.example.com',
        }
      : {}),
    verificationOnly: true,
    pairWidths: true,
  });
  if (paired) {
    await expect(run).resolves.toMatchObject({
      originPairs: [
        'https://shop.example.com',
        'https://preview.example.com',
      ].map((hostOrigin) => ({
        hostOrigin,
        captures: [{ width: 390 }, { width: 1440 }],
      })),
    });
    expect(f.launch).toHaveBeenCalledOnce();
    expect(newContext).toHaveBeenCalledTimes(4);
    expect(closeContext).toHaveBeenCalledTimes(4);
    expect(page.goto.mock.calls.map((call) => call[0])).toEqual([
      'https://shop.example.com',
      'https://shop.example.com',
      'https://preview.example.com',
      'https://preview.example.com',
    ]);
    return;
  }
  if (decodes) {
    await expect(run).resolves.toMatchObject({
      captures: [
        { width: 390, engine: workerInput().engine, status: 'passed' },
        { width: 1440, engine: workerInput().engine, status: 'passed' },
      ],
    });
    expect(f.launch).toHaveBeenCalledOnce();
    expect(newContext).toHaveBeenCalledTimes(2);
    expect(closeContext).toHaveBeenCalledTimes(2);
    expect(closeContext.mock.invocationCallOrder[0]).toBeLessThan(
      newContext.mock.invocationCallOrder[1] ?? 0
    );
  } else await expect(run).rejects.toThrow('Invalid image');
  expect(decode).toHaveBeenCalledTimes(decodes ? 2 : 1);
});

it('rejects repeated origins before launching a paired browser', async () => {
  const hostOrigin = 'https://shop.example.com';
  await expect(
    runCheckpointB({
      ...workerInput(),
      hostOrigin,
      secondHostOrigin: hostOrigin,
      pairWidths: true,
      verificationOnly: true,
    })
  ).rejects.toThrow('INVALID_CAPTURE_PAIR');
  expect(f.launch).not.toHaveBeenCalled();
});
