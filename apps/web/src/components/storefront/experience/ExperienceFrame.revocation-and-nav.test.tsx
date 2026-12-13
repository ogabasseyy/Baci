import { act, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

const bindings = vi.hoisted(
  () =>
    [] as Array<{
      destroy: ReturnType<typeof vi.fn>;
      expire: () => void;
      binding: unknown;
      ready: () => void;
      receive: (data: unknown, port: MessagePort) => void;
      send: ReturnType<typeof vi.fn>;
    }>
);
vi.mock('./experience-launch-channel', () => ({
  bindExperiencePort: (
    _frame: unknown,
    _binding: unknown,
    _receive: (data: unknown, port: MessagePort) => void,
    expire: () => void,
    ready: () => void
  ) => {
    const send = vi.fn();
    const destroy = vi.fn(() => expire());
    bindings.push({
      destroy,
      expire,
      binding: _binding,
      ready,
      receive: _receive,
      send,
    });
    return { destroy, send };
  },
}));

import { ExperienceFrame } from './ExperienceFrame';
import type { ExperienceFrameLaunch } from './experience-frame-types';

afterEach(() => vi.useRealTimers());

function baseLaunch(
  instanceId: string,
  expiresAt = Date.now() + 600000
): ExperienceFrameLaunch {
  return {
    instanceId,
    nonce: 'n',
    buildDigest: 'a'.repeat(64),
    src: 'https://store.example/public',
    expiresAt,
    canonicalBase: 'https://store.example',
    routes: [{ path: '/', view: 'home' }],
    bootstrap: {
      route: {
        epoch: 1,
        routeId: 'home',
        canonicalPath: '/',
        params: {},
        publicDataRevision: 'r',
      },
      catalog: { products: [], revision: 'r' },
      capabilities: [],
    },
  };
}

function publishedHost(
  launch: ExperienceFrameLaunch,
  active: () => boolean,
  failed = vi.fn()
) {
  return {
    current: () => ({
      bootstrap: launch.bootstrap,
      route: launch.bootstrap.route,
      binding: {
        instanceId: launch.instanceId,
        buildDigest: launch.buildDigest,
        shopperPartition: 'document',
      },
      revision: 'r',
      generation: 1,
      active: active(),
      transition: false,
    }),
    dispatch: vi.fn(),
    navigate: vi.fn(),
    resolveNavigation: vi.fn(async (path: string) => path),
    subscribe: () => () => {},
    failed,
  };
}

it('destroys an initial host channel immediately when admission is denied', async () => {
  vi.useFakeTimers();
  const launch = baseLaunch('denied-binding');
  const isActive = vi.fn(async () => false);
  render(
    <ExperienceFrame
      launch={launch}
      isActive={isActive}
      host={publishedHost(launch, () => false)}
      admitted={false}
      presented={false}
    />
  );

  await act(async () => {
    vi.advanceTimersByTime(1000);
    await Promise.resolve();
    await Promise.resolve();
  });

  expect(isActive).toHaveBeenCalledOnce();
  expect(bindings.at(-1)?.destroy).toHaveBeenCalled();
  expect(screen.getByRole('alert', { hidden: true })).toHaveTextContent(
    'Custom storefront unavailable. Continue in the native store.'
  );
});

it('expires an initial host binding that remains unresolved at its bounded deadline', async () => {
  vi.useFakeTimers();
  const launch = baseLaunch('stalled-binding');
  const isActive = vi.fn(() => new Promise<boolean>(() => {}));
  render(
    <ExperienceFrame
      launch={launch}
      isActive={isActive}
      host={publishedHost(launch, () => false)}
      admitted={false}
      presented={false}
    />
  );

  await act(async () => {
    vi.advanceTimersByTime(9000);
    await Promise.resolve();
  });
  expect(isActive).toHaveBeenCalledOnce();
  expect(screen.queryByRole('alert')).toBeNull();
  await act(async () => {
    vi.advanceTimersByTime(1000);
    await Promise.resolve();
  });
  expect(screen.getByRole('alert', { hidden: true })).toHaveTextContent(
    'Custom storefront unavailable. Continue in the native store.'
  );
});

it('destroys an already-admitted channel immediately when the host is revoked', async () => {
  vi.useFakeTimers();
  const launch = baseLaunch('revoked-host');
  const hostActive = { value: true };
  const failed = vi.fn();
  render(
    <ExperienceFrame
      launch={launch}
      isActive={async () => true}
      host={publishedHost(launch, () => hostActive.value, failed)}
    />
  );
  hostActive.value = false;

  await act(async () => {
    vi.advanceTimersByTime(1000);
    await Promise.resolve();
  });

  expect(screen.getByRole('alert', { hidden: true })).toHaveTextContent(
    'Custom storefront unavailable. Continue in the native store.'
  );
  expect(bindings.at(-1)?.destroy).toHaveBeenCalled();
  expect(failed).toHaveBeenCalledOnce();
});

it('expires a private preview at its launch deadline', async () => {
  vi.useFakeTimers();
  const launch: ExperienceFrameLaunch = {
    ...baseLaunch('expired-preview', Date.now() + 1500),
    src: 'http://127.0.0.1:4101/private',
    canonicalBase: window.location.origin,
  };
  render(<ExperienceFrame launch={launch} isActive={async () => true} />);

  await act(async () => {
    vi.advanceTimersByTime(2000);
    await Promise.resolve();
  });

  expect(screen.getByRole('alert')).toHaveTextContent(
    'Preview expired. Create a fresh owner launch.'
  );
});

it('sends SDK navigation results through epoch-tracking channel.send', async () => {
  const launch: ExperienceFrameLaunch = {
    ...baseLaunch('sdk-nav'),
    src: 'http://127.0.0.1:4101/private',
    canonicalBase: window.location.origin,
    bootstrap: {
      ...baseLaunch('sdk-nav').bootstrap,
      capabilities: ['navigation'],
    },
    routes: [
      { path: '/', view: 'home' },
      { path: '/pages/story', view: 'editorial' },
      { path: '/cart', view: 'cart' },
    ],
  };
  render(<ExperienceFrame launch={launch} isActive={async () => true} />);
  const binding = bindings.at(-1);
  if (!binding) throw Error('No channel');
  const postMessage = vi.fn();
  await act(async () => {
    binding.receive(
      {
        protocol: 'baci-commerce/1',
        requestId: 'nav',
        instanceId: 'sdk-nav',
        buildDigest: launch.buildDigest,
        routeEpoch: 1,
        capability: 'navigation',
        method: 'navigation.go',
        args: { path: '/pages/story' },
      },
      { postMessage } as unknown as MessagePort
    );
  });
  expect(binding.send).toHaveBeenCalledWith({
    type: 'route',
    route: expect.objectContaining({ epoch: 2, canonicalPath: '/pages/story' }),
  });

  await act(async () => {
    binding.receive(
      {
        protocol: 'baci-commerce/1',
        requestId: 'nav-cart',
        instanceId: 'sdk-nav',
        buildDigest: launch.buildDigest,
        routeEpoch: 2,
        capability: 'navigation',
        method: 'navigation.go',
        args: { path: '/cart' },
      },
      { postMessage } as unknown as MessagePort
    );
  });
  expect(binding.send).toHaveBeenLastCalledWith({
    type: 'route',
    route: expect.objectContaining({
      epoch: 3,
      routeId: 'cart',
      canonicalPath: '/cart',
    }),
  });
});

it('closes without claiming expiry when preview access cannot be verified', async () => {
  vi.useFakeTimers();
  const launch = {
    ...baseLaunch('lost-preview-access'),
    src: 'http://127.0.0.1:4101/private',
    canonicalBase: window.location.origin,
  };
  render(<ExperienceFrame launch={launch} isActive={async () => false} />);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1000);
  });
  expect(screen.getByRole('alert')).toHaveTextContent(
    'Preview unavailable. Reopen the preview to check access.'
  );
  expect(screen.queryByTitle('Private full-code experience')).toBeNull();
});
