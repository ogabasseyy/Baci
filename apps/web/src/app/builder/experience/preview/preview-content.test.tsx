import { expect, it, vi } from 'vitest';

const session = vi.hoisted(() => ({ active: true }));
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: {
      getUser: async () => ({
        data: { user: session.active ? { id: 'owner' } : null },
        error: null,
      }),
    },
  }),
}));

import { PreviewClient } from './preview-client';
import { PrivatePreviewContent } from './preview-content';

it('passes the requested route into the interactive owner preview', async () => {
  const page = await PrivatePreviewContent({
    searchParams: Promise.resolve({
      merchant: '11111111-1111-4111-8111-111111111111',
      build: '22222222-2222-4222-8222-222222222222',
      routeId: '/collections/all',
    }),
  });
  expect(page.type).toBe(PreviewClient);
  expect(page.props.routeId).toBe('/collections/all');
});

it('shows the apex-assisted shell only for valid pilot links without a local session', async () => {
  session.active = false;
  vi.stubEnv('BUILDER_PRIVATE_PILOT', '1');
  try {
    const merchant = '11111111-1111-4111-8111-111111111111';
    const build = '22222222-2222-4222-8222-222222222222';
    const searchParams = Promise.resolve({
      merchant,
      build,
      routeId: 'home',
      redirect: 'https://other.example',
    });
    const shell = await PrivatePreviewContent({ searchParams });
    expect(shell.type).toBe(PreviewClient);
    expect(decodeURIComponent(shell.props.signInFallback)).toBe(
      `/login?redirect=/builder/experience/preview?merchant=${merchant}&build=${build}&routeId=home`
    );
    expect(
      (
        await PrivatePreviewContent({
          searchParams: Promise.resolve({ merchant }),
        })
      ).type
    ).not.toBe(PreviewClient);
    vi.stubEnv('BUILDER_PRIVATE_PILOT', '0');
    expect((await PrivatePreviewContent({ searchParams })).type).not.toBe(
      PreviewClient
    );
  } finally {
    session.active = true;
    vi.unstubAllEnvs();
  }
});

it('offers a pilot account switch returning only to the validated preview', async () => {
  const merchant = '11111111-1111-4111-8111-111111111111';
  const build = '22222222-2222-4222-8222-222222222222';
  const searchParams = Promise.resolve({
    merchant,
    build,
    routeId: '/sale',
    redirect: 'https://other.example',
  });
  vi.stubEnv('BUILDER_PRIVATE_PILOT', '1');
  vi.stubEnv('NEXT_PUBLIC_ROOT_DOMAIN', 'builder-mcp.usebaci.com');
  try {
    const page = await PrivatePreviewContent({ searchParams });
    expect(page.props.ownerLogin?.props.redirectTo).toBe(
      `/builder/experience/preview?merchant=${merchant}&build=${build}&routeId=%2Fsale`
    );
    vi.stubEnv('BUILDER_PRIVATE_PILOT', '0');
    expect(
      (await PrivatePreviewContent({ searchParams })).props.ownerLogin
    ).toBeUndefined();
  } finally {
    vi.unstubAllEnvs();
  }
});
