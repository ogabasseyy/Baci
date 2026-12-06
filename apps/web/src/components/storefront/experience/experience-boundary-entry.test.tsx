import type { PublicBootstrap } from '@baci/shared/experience';
import { render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ExperienceBoundaryData } from '@/lib/experience/storefront-runtime';
import { ExperienceBoundaryEntry } from './experience-boundary-entry';

const boundarySpy =
  vi.fn<
    (props: { data: ExperienceBoundaryData; fallback: ReactNode }) => void
  >();
const fallbackSpy =
  vi.fn<
    (props: {
      bootstrap: PublicBootstrap;
      canonicalBase: string;
      merchantId: string;
      title: string;
    }) => void
  >();

vi.mock('./ExperienceRouteBoundary', () => ({
  ExperienceRouteBoundary: ({
    data,
    fallback,
  }: {
    data: ExperienceBoundaryData;
    fallback: ReactNode;
  }) => {
    boundarySpy({ data, fallback });
    return (
      <div data-testid="route-boundary" data-title={data.title}>
        {fallback}
      </div>
    );
  },
}));

vi.mock('./ExperienceEngineFallback', () => ({
  ExperienceEngineFallback: (props: {
    bootstrap: PublicBootstrap;
    canonicalBase: string;
    merchantId: string;
    title: string;
  }) => {
    fallbackSpy(props);
    return (
      <div
        data-testid="engine-fallback"
        data-merchant-id={props.merchantId}
        data-canonical-base={props.canonicalBase}
        data-title={props.title}
      />
    );
  },
}));

describe('ExperienceBoundaryEntry', () => {
  const bootstrap: PublicBootstrap = {
    merchantSlug: 'acme',
    currency: 'NGN',
    route: {
      epoch: 1,
      routeId: 'home',
      params: {},
      canonicalPath: '/',
      publicDataRevision: 'rev-1',
    },
    catalog: {
      products: [],
      revision: 'cat-1',
    },
    capabilities: [],
  };

  const data = {
    bootstrap,
    title: 'Acme Home',
    canonicalUrl: 'https://acme.example/',
    stateUrl: 'https://acme.example/state',
    manifest: {
      merchantId: '00000000-0000-4000-8000-000000000001',
      buildDigest: 'a'.repeat(64),
      version: 1,
      policyRevision: 'pol-1',
      assetsDigest: 'b'.repeat(64),
      routes: [{ path: '/', view: 'home' }],
      assets: [],
      capabilities: [],
    },
    launch: {
      src: 'https://sandbox.example/',
      buildDigest: 'digest-1',
      instanceId: 'inst-1',
      nonce: 'nonce-1',
      expiresAt: 1_700_000_000,
      bootstrap,
      routes: [{ path: '/', view: 'home' }],
      canonicalBase: 'https://acme.example',
    },
  } satisfies ExperienceBoundaryData;

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('lazy-loads ExperienceRouteBoundary and ExperienceEngineFallback with semanticFallback', async () => {
    render(
      <ExperienceBoundaryEntry
        bootstrap={bootstrap}
        canonicalBase="https://acme.example"
        data={data}
        merchantId="merchant-1"
        semanticFallback={<div data-testid="semantic-fallback">Semantic</div>}
        title="Acme Home"
      />
    );

    expect(screen.getByTestId('semantic-fallback')).toBeInTheDocument();

    await waitFor(() => {
      expect(screen.getByTestId('route-boundary')).toBeInTheDocument();
      expect(screen.getByTestId('engine-fallback')).toBeInTheDocument();
    });

    expect(boundarySpy.mock.calls[0]?.[0].data).toBe(data);
    expect(fallbackSpy).toHaveBeenCalledWith({
      bootstrap,
      canonicalBase: 'https://acme.example',
      merchantId: 'merchant-1',
      title: 'Acme Home',
    });
    expect(screen.getByTestId('semantic-fallback')).toBeInTheDocument();
  });
});
