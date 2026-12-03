import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { EkaetteRichAttachments } from './ekaette-rich-attachments';

describe('EkaetteRichAttachments', () => {
  it('renders nothing when no rich attachments are supplied', () => {
    const { container } = render(<EkaetteRichAttachments />);
    expect(container).toBeEmptyDOMElement();
  });

  it('renders comparison card rows with truthful availability labels', () => {
    render(
      <EkaetteRichAttachments
        comparisonCard={{
          title: 'Compare options',
          items: [
            {
              slug: 'iphone-15-pro',
              name: 'iPhone 15 Pro',
              brand: 'Apple',
              priceLabel: '₦1,450,000',
              availability: 'in_stock',
              variantSummary: '256GB · New',
              specSummary: 'Titanium frame',
            },
            {
              slug: 'pixel-9',
              name: 'Pixel 9',
              priceLabel: '₦980,000',
              availability: 'out_of_stock',
            },
            {
              slug: 'galaxy-s24',
              name: 'Galaxy S24',
              priceLabel: 'From ₦1,100,000',
              availability: 'check_options',
            },
          ],
        }}
      />
    );

    const table = screen.getByRole('table');
    expect(table).toHaveTextContent('iPhone 15 Pro');
    expect(table).toHaveTextContent('256GB · New · Titanium frame');
    expect(screen.getByText('In stock')).toBeInTheDocument();
    expect(screen.getByText('Out of stock')).toBeInTheDocument();
    expect(screen.getByText('Check options')).toBeInTheDocument();
  });

  it('renders official specs and rejects non-HTTPS or invalid source links', () => {
    render(
      <EkaetteRichAttachments
        specHighlights={[
          {
            productName: 'iPhone 15 Pro',
            topic: 'MagSafe support',
            summary: 'Supports MagSafe up to 15W.',
            source: 'https://support.apple.com/iphone-15-pro',
          },
          {
            productName: 'HTTP Device',
            topic: 'display specifications',
            summary: 'OLED panel.',
            source: 'http://example.com/specs',
          },
          {
            productName: 'Script Device',
            topic: 'camera specifications',
            summary: '48MP main sensor.',
            source: 'javascript:alert(1)',
          },
        ]}
      />
    );

    const links = screen.getAllByRole('link', { name: 'Source' });
    expect(links).toHaveLength(1);
    expect(links[0]).toHaveAttribute(
      'href',
      'https://support.apple.com/iphone-15-pro'
    );
    expect(links[0]).toHaveAttribute('target', '_blank');
    expect(links[0]).toHaveAttribute('rel', 'noopener noreferrer');
    expect(screen.getByText(/OLED panel\./)).toBeInTheDocument();
    expect(screen.getByText(/48MP main sensor\./)).toBeInTheDocument();
  });

  it('renders delivery quotes with free shipping and NGN formatted options', () => {
    render(
      <EkaetteRichAttachments
        deliveryQuote={{
          state: 'Lagos',
          currency: 'NGN',
          timelineNote: 'Estimated delivery to Lagos: 1-2 business days.',
          options: [
            {
              displayName: 'Store Pickup',
              price: 0,
              currency: 'NGN',
              isPickup: true,
            },
            {
              displayName: 'Standard Courier',
              price: 4500,
              currency: 'NGN',
              deliveryRange: '1-2 business days',
            },
          ],
        }}
      />
    );

    expect(screen.getByText('Delivery to Lagos')).toBeInTheDocument();
    expect(
      screen.getByText('Estimated delivery to Lagos: 1-2 business days.')
    ).toBeInTheDocument();
    expect(screen.getByText(/Store Pickup/)).toBeInTheDocument();
    expect(screen.getByText(/Free/)).toBeInTheDocument();
    expect(screen.getByText(/Standard Courier/)).toBeInTheDocument();
    expect(screen.getByText(/4,500/)).toBeInTheDocument();
  });
});
