import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { expect, it, vi } from 'vitest';

const f = vi.hoisted(() => ({
  merchant: vi.fn(),
  head: vi.fn(),
  boundary: vi.fn(),
}));
vi.mock('@/lib/cached-data', () => ({ getRequestScopedMerchant: f.merchant }));
vi.mock('@/lib/experience/published-manifest', () => ({
  loadPublishedExperience: f.head,
}));
vi.mock('@/lib/experience/route-data-revision', () => ({
  resolveExperienceBoundary: f.boundary,
}));
vi.mock(
  '@/components/storefront/experience/experience-server-boundary',
  () => ({
    ExperienceServerBoundary: ({ fallback }: { fallback: ReactNode }) =>
      fallback,
  })
);
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw Error('NOT_FOUND');
  },
}));

import { ResolvedCollectionPage } from './collection-page-runtime';
import { generateMetadata } from './page';

it('keeps canonical collection metadata bound to an existing published route and rejects missing handles', async () => {
  f.merchant.mockResolvedValue({ id: 'm', slug: 'qa1' });
  f.head.mockResolvedValue({
    routes: [{ path: '/collections/[handle]', view: 'collection' }],
  });
  f.boundary.mockResolvedValue({
    title: 'Synthetic collection',
    canonicalUrl: 'http://localhost/qa1/collections/all',
  });
  expect(
    await generateMetadata({
      params: Promise.resolve({ slug: 'qa1', handle: 'all' }),
    })
  ).toMatchObject({
    alternates: { canonical: 'http://localhost/qa1/collections/all' },
  });
  f.boundary.mockResolvedValue(null);
  await expect(
    generateMetadata({
      params: Promise.resolve({ slug: 'qa1', handle: 'missing' }),
    })
  ).rejects.toThrow('NOT_FOUND');
});

it('applies the Ogabassey layout to an existing collection boundary', async () => {
  f.merchant.mockResolvedValue({ id: 'm', slug: 'ogabassey' });
  f.head.mockResolvedValue({
    routes: [{ path: '/collections/[handle]', view: 'collection' }],
  });
  f.boundary.mockResolvedValue({
    title: 'Synthetic collection',
    canonicalUrl: 'https://ogabassey.com/collections/all',
  });

  render(
    await ResolvedCollectionPage({
      params: Promise.resolve({ slug: 'ogabassey', handle: 'all' }),
    })
  );

  const heading = await screen.findByRole('heading', {
    name: 'Synthetic collection',
  });
  expect(heading.closest('[data-ogabassey-index]')).toHaveAttribute(
    'data-ogabassey-index',
    'collection'
  );
});
