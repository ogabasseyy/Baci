import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { ExperiencePreviewNavigation } from './ExperiencePreviewNavigation';
import type { ExperienceFrameLaunch } from './experience-frame-types';

it('renders preview routes and joins canonical paths with demo substitutions', () => {
  const onNavigate = vi.fn();
  const routes: ExperienceFrameLaunch['routes'] = [
    { path: '/', view: 'home' },
    { path: '/collections/[slug]', view: 'collection' },
    { path: '/products/[slug]/[variant]', view: 'product' },
    { path: '/pages/:slug', view: 'editorial' },
    { path: '/cart', view: 'cart' },
  ];
  render(
    <ExperiencePreviewNavigation
      canonicalBase="https://preview.example/"
      routes={routes}
      onNavigate={onNavigate}
    />
  );

  const nav = screen.getByRole('navigation', { name: 'Preview routes' });
  expect(nav.querySelectorAll('button')).toHaveLength(5);
  for (const view of ['home', 'collection', 'product', 'editorial', 'cart'])
    expect(screen.getByRole('button', { name: view })).toBeTruthy();

  fireEvent.click(screen.getByRole('button', { name: 'collection' }));
  fireEvent.click(screen.getByRole('button', { name: 'product' }));
  fireEvent.click(screen.getByRole('button', { name: 'editorial' }));
  fireEvent.click(screen.getByRole('button', { name: 'cart' }));

  expect(onNavigate.mock.calls).toEqual([
    ['https://preview.example/collections/devices'],
    ['https://preview.example/products/device/variant-1'],
    ['https://preview.example/pages/design'],
    ['https://preview.example/cart'],
  ]);
});

it('builds multi-parameter collection and product preview URLs from representative bootstrap catalog products', () => {
  const onNavigate = vi.fn();
  const routes: ExperienceFrameLaunch['routes'] = [
    { path: '/:category', view: 'collection' },
    { path: '/:category/:productSlug', view: 'product' },
  ];
  render(
    <ExperiencePreviewNavigation
      canonicalBase="https://preview.example/"
      routes={routes}
      products={[
        {
          id: 'prod-001',
          slug: 'iphone-16-pro',
          name: 'iPhone 16 Pro',
          price: 1500000,
          currency: 'NGN',
          image: null,
          canonicalPath: '/smartphones/iphone-16-pro',
          variants: [{ id: 'var-256', label: '256GB', available: true }],
        },
      ]}
      onNavigate={onNavigate}
    />
  );

  fireEvent.click(screen.getByRole('button', { name: 'collection' }));
  fireEvent.click(screen.getByRole('button', { name: 'product' }));

  expect(onNavigate.mock.calls).toEqual([
    ['https://preview.example/smartphones'],
    ['https://preview.example/smartphones/iphone-16-pro'],
  ]);
});

it('derives :sku, :brand, :condition, and :categoryId qualifiers from concrete canonical routes and disables unresolvable catalog qualifiers', () => {
  const onNavigate = vi.fn();
  const routes: ExperienceFrameLaunch['routes'] = [
    { path: '/brands/:brand', view: 'collection' },
    { path: '/brands/:brand/:condition/:sku', view: 'product' },
    { path: '/c/:categoryId/:slug', view: 'product' },
  ];
  render(
    <ExperiencePreviewNavigation
      canonicalBase="https://preview.example/"
      routes={routes}
      products={[
        {
          id: 'prod-001',
          slug: 'iphone-16-pro',
          name: 'iPhone 16 Pro',
          price: 1500000,
          currency: 'NGN',
          image: null,
          canonicalPath: '/brands/Apple/New/OGB-IPH16-256',
          variants: [{ id: 'var-256', label: '256GB', available: true }],
        },
      ]}
      onNavigate={onNavigate}
    />
  );

  const buttons = screen.getAllByRole('button');
  expect(buttons).toHaveLength(3);
  expect(buttons[2]).toBeDisabled();

  fireEvent.click(buttons[0]);
  fireEvent.click(buttons[1]);
  fireEvent.click(buttons[2]);

  expect(onNavigate.mock.calls).toEqual([
    ['https://preview.example/brands/Apple'],
    ['https://preview.example/brands/Apple/New/OGB-IPH16-256'],
  ]);
});
it('distinguishes multiple named pages in the standalone capture host', () => {
  render(
    <ExperiencePreviewNavigation
      canonicalBase="https://preview.example/"
      routes={[
        { path: '/pages/studio', view: 'editorial' },
        { path: '/pages/our-story', view: 'editorial' },
      ]}
      onNavigate={vi.fn()}
    />
  );
  expect(screen.getByRole('button', { name: 'our story' })).toHaveStyle({
    whiteSpace: 'nowrap',
  });
  expect(screen.getByRole('navigation')).toHaveStyle({ display: 'flex' });
});
