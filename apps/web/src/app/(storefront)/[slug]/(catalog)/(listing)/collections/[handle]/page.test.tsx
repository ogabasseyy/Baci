import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import { OGABASSEY_TEMPLATE_ID } from '@/config/templates';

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

it('applies the collection layout when the merchant uses the Ogabassey template', async () => {
  f.merchant.mockResolvedValue({
    id: 'm',
    slug: 'example-electronics',
    template_id: OGABASSEY_TEMPLATE_ID,
  });
  f.head.mockResolvedValue({
    routes: [{ path: '/collections/[handle]', view: 'collection' }],
  });
  f.boundary.mockResolvedValue({
    title: 'Synthetic collection',
    canonicalUrl: 'https://example-electronics.test/collections/all',
  });

  render(
    await ResolvedCollectionPage({
      params: Promise.resolve({ slug: 'example-electronics', handle: 'all' }),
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

it('does not expose metadata or content for unpublished storefront collections', async () => {
  f.merchant.mockResolvedValue({ id: 'm', slug: 'qa1', is_published: false });
  f.head.mockClear();
  const props = { params: Promise.resolve({ slug: 'qa1', handle: 'all' }) };

  await expect(generateMetadata(props)).rejects.toThrow('NOT_FOUND');
  await expect(ResolvedCollectionPage(props)).rejects.toThrow('NOT_FOUND');
  expect(f.head).not.toHaveBeenCalled();
});
