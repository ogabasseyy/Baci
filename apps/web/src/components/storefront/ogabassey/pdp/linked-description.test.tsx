import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { sanitizeForSafeHtml } from '@/components/ui/sanitized-html';
import { getDescriptionTargets } from './description-targets';
import { LinkedDescription } from './linked-description';

vi.mock('./description-targets', () => ({ getDescriptionTargets: vi.fn() }));
const props = {
  product: { id: '1', name: 'iPhone 16', slug: 'iphone-16' },
  html: sanitizeForSafeHtml(
    '<p>Compare iPhone 15 with iPhone 16.</p><script>alert(1)</script>'
  ),
  fallback: <p>original</p>,
};
it('renders a sanitized, crawlable link and retains the exact copy', async () => {
  vi.mocked(getDescriptionTargets).mockResolvedValue([
    {
      id: '2',
      name: 'iPhone 15',
      slug: 'iphone-15',
      href: '/smartphones/iphone-15',
    },
  ]);
  const result = renderToStaticMarkup(await LinkedDescription(props));
  expect(result).toContain('href="/smartphones/iphone-15"');
  expect(result.replace(/<[^>]*>/g, '')).toBe(
    'Compare iPhone 15 with iPhone 16.'
  );
});
it('keeps the original on failure', async () => {
  vi.mocked(getDescriptionTargets).mockRejectedValue(new Error('timeout'));
  expect(await LinkedDescription(props)).toBe(props.fallback);
});
