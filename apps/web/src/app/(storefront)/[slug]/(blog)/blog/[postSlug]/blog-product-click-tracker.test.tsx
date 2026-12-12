// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { BlogProductClickTracker } from './blog-product-click-tracker';

const capture = vi.hoisted(() => vi.fn());
vi.mock('@/lib/posthog/public-blog-pageview', () => ({
  capturePublicBlogInteraction: capture,
}));

it('records only an in-article local handset destination and strips query data', () => {
  vi.stubGlobal(
    'location',
    new URL('https://ogabassey.com/blog/test?ref=ignored')
  );
  try {
    const tracker = render(
      <>
        <BlogProductClickTracker />
        <article>
          <a href="https://ogabassey.com/smartphones/phone-one?test=secret#section">
            <strong>Phone</strong>
          </a>
          <a href="https://external.example/smartphones/foo">External</a>
          <a href="https://ogabassey.com/smartphones/brands/tecno">Hub</a>
          <a href="https://ogabassey.com/smartphones/compare?ids=a,b">
            Compare
          </a>
        </article>
        <a href="https://ogabassey.com/smartphones/nav">Menu</a>
      </>
    );
    const preventNavigation = (event: Event) => event.preventDefault();
    document.addEventListener('click', preventNavigation);
    try {
      for (const name of ['External', 'Hub', 'Compare', 'Menu', 'Phone'])
        fireEvent.click(screen.getByText(name));
    } finally {
      document.removeEventListener('click', preventNavigation);
    }
    expect(capture).toHaveBeenCalledExactlyOnceWith(
      'blog_smartphone_click',
      undefined,
      'https://ogabassey.com/blog/test',
      '/smartphones/phone-one'
    );
    tracker.unmount();
  } finally {
    vi.unstubAllGlobals();
  }
});
