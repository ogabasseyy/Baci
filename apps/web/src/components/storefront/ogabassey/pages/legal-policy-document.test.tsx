import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { OgabasseyV2LegalDispute } from './legal-dispute';
import { OgabasseyV2PrivacyPolicy } from './privacy-policy';

describe.each([
  { name: 'Privacy', Page: OgabasseyV2PrivacyPolicy },
  { name: 'Terms', Page: OgabasseyV2LegalDispute },
])('$name document navigation', ({ name, Page }) => {
  it('links to actual policy headings and keeps one main heading', () => {
    render(<Page merchant={{ slug: 'ogabassey' }} />);
    const main = screen.getByRole('main');
    const navigation = within(main).getByRole('navigation', {
      name: 'On this page',
    });
    const headings = within(main).getAllByRole('heading', { level: 2 });
    const links = within(navigation).getAllByRole('link');
    expect(links).toHaveLength(headings.length);
    for (const [index, link] of links.entries()) {
      const heading = headings[index];
      expect(link).toHaveAttribute('href', `#${heading.id}`);
      expect(link).toHaveTextContent(heading.textContent ?? '');
    }
    expect(within(main).getAllByRole('heading', { level: 1 })).toHaveLength(1);
  });

  it('keeps merchant-authored policy content as the document body', () => {
    render(
      <Page
        merchant={{
          slug: 'ogabassey',
          pages: {
            privacy: '<p>Custom privacy content.</p>',
            terms: '<p>Custom terms content.</p>',
          },
        }}
      />
    );
    const main = screen.getByRole('main');
    expect(
      within(main).getByText(/custom (privacy|terms) content/i)
    ).toBeVisible();
    const navigation = within(main).getByRole('navigation', {
      name: 'On this page',
    });
    expect(within(navigation).getAllByRole('link')).toHaveLength(
      name === 'Terms' ? 3 : 2
    );
    if (name === 'Terms') {
      expect(
        within(navigation).getByRole('link', {
          name: 'Share & Earn gifts and commissions',
        })
      ).toHaveAttribute('href', '#share-earn');
    }
    expect(
      within(navigation).queryByRole('link', { name: 'Information We Collect' })
    ).not.toBeInTheDocument();
    expect(
      within(navigation).queryByRole('link', { name: 'Governing Law' })
    ).not.toBeInTheDocument();
  });
});
