import { act, render, screen } from '@testing-library/react';
import { StrictMode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';

const bindings = vi.hoisted(
  () =>
    [] as Array<{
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
    bindings.push({
      expire,
      binding: _binding,
      ready,
      receive: _receive,
      send,
    });
    return { destroy: expire, send };
  },
}));

import { ExperienceFrame } from './ExperienceFrame';
import type { ExperienceFrameLaunch } from './experience-frame-types';

afterEach(() => vi.useRealTimers());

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

function baseLaunch(
  instanceId: string,
  canonicalBase = 'https://store.example',
  src = 'https://store.example/public'
): ExperienceFrameLaunch {
  return {
    instanceId,
    nonce: 'n',
    buildDigest: 'a'.repeat(64),
    src,
    expiresAt: Date.now() + 600000,
    canonicalBase,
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

it('StrictMode cleanup is silent and a fresh launch recovers after real expiration', () => {
  const launch = baseLaunch(
    'first',
    window.location.origin,
    'http://127.0.0.1:4101/private'
  );
  const active = async () => true;
  const view = render(
    <StrictMode>
      <ExperienceFrame launch={launch} isActive={active} />
    </StrictMode>
  );
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.getByTitle('Private full-code experience')).toBeTruthy();
  act(() => bindings.at(-1)?.expire());
  expect(screen.getByRole('alert')).toBeTruthy();
  view.rerender(
    <StrictMode>
      <ExperienceFrame
        launch={{ ...launch, instanceId: 'second', nonce: 'next' }}
        isActive={active}
      />
    </StrictMode>
  );
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.getByTitle('Private full-code experience')).toBeTruthy();
});
it('uses trusted published dispatch without adding a mock commerce controller', () => {
  const launch = baseLaunch(
    'public',
    window.location.origin,
    'http://127.0.0.1:4101/public'
  );
  const fresh = {
    ...launch.bootstrap,
    route: { ...launch.bootstrap.route, epoch: 4 },
  };
  const host = {
    ...publishedHost(launch, () => true),
    current: () => ({
      bootstrap: fresh,
      route: fresh.route,
      binding: {
        instanceId: 'public',
        buildDigest: launch.buildDigest,
        shopperPartition: 'document',
      },
      revision: 'r',
      generation: 1,
      active: true,
      transition: false,
    }),
  };
  render(
    <ExperienceFrame launch={launch} isActive={async () => true} host={host} />
  );
  expect(screen.getByTitle('Storefront experience')).toBeTruthy();
  expect(screen.queryByText('Private preview · synthetic commerce')).toBeNull();
  expect(bindings.at(-1)?.binding).toMatchObject({
    bootstrap: { route: { epoch: 4 } },
  });
});

it('keeps a preloaded published frame hidden until admitted and bridge-ready', () => {
  const launch = baseLaunch('preloaded');
  const ready = vi.fn();
  const failed = vi.fn();
  const host = {
    ...publishedHost(launch, () => true, failed),
    ready,
  };
  const view = render(
    <ExperienceFrame
      launch={launch}
      isActive={async () => true}
      host={host}
      admitted={false}
      presented={false}
    />
  );
  const section = screen.getByTitle('Storefront experience').parentElement;
  expect(section).toHaveAttribute('aria-hidden', 'true');
  expect(section).toHaveAttribute('inert');
  act(() => bindings.at(-1)?.ready());
  expect(ready).not.toHaveBeenCalled();
  expect(section).toHaveAttribute('aria-hidden', 'true');

  view.rerender(
    <ExperienceFrame
      launch={launch}
      isActive={async () => true}
      host={host}
      admitted
      presented={false}
    />
  );
  expect(ready).toHaveBeenCalledTimes(1);
  expect(section).toHaveAttribute('aria-hidden', 'true');
  expect(section).toHaveAttribute('inert');

  view.rerender(
    <ExperienceFrame
      launch={launch}
      isActive={async () => true}
      host={host}
      admitted
      presented
    />
  );
  expect(section).not.toHaveAttribute('aria-hidden', 'true');
  act(() => bindings.at(-1)?.expire());
  expect(failed).toHaveBeenCalledTimes(1);
  expect(section).toHaveAttribute('aria-hidden', 'true');
  expect(section).toHaveAttribute('inert');
});

it('keeps the channel during bounded initial host binding and survives a valid renewal', async () => {
  vi.useFakeTimers();
  const launch = baseLaunch('initial-binding');
  let resolveActive: (value: boolean) => void = () => {};
  const isActive = vi.fn(
    () =>
      new Promise<boolean>((resolve) => {
        resolveActive = resolve;
      })
  );
  const hostActive = { value: false };
  render(
    <ExperienceFrame
      launch={launch}
      isActive={isActive}
      host={publishedHost(launch, () => hostActive.value)}
      admitted={false}
      presented={false}
    />
  );

  await act(async () => {
    vi.advanceTimersByTime(1000);
    await Promise.resolve();
  });
  expect(isActive).toHaveBeenCalledOnce();
  expect(screen.queryByRole('alert')).toBeNull();

  hostActive.value = true;
  await act(async () => resolveActive(true));
  await act(async () => {
    vi.advanceTimersByTime(1000);
    await Promise.resolve();
  });
  expect(screen.queryByRole('alert')).toBeNull();
});
