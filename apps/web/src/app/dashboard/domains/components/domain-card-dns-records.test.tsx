// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { DomainCardDnsRecords } from './domain-card-dns-records';

describe('DomainCardDnsRecords', () => {
  it('renders nothing when records array is empty', () => {
    const { container } = render(<DomainCardDnsRecords records={[]} />);
    expect(container.firstChild).toBeNull();
  });

  it('renders required DNS records when provided', () => {
    render(
      <DomainCardDnsRecords
        records={[
          {
            name: 'shop.example.com',
            purpose: 'routing',
            status: 'pending',
            type: 'CNAME',
            value: 'customers.usebaci.com',
          },
          {
            name: '_cf-custom-hostname.shop.example.com',
            purpose: 'cloudflare_ownership',
            status: 'pending',
            type: 'TXT',
            value: 'cf-token-1',
          },
        ]}
      />
    );

    expect(
      screen.getByText('Required DNS records to complete verification:')
    ).toBeTruthy();
    expect(screen.getByText('customers.usebaci.com')).toBeTruthy();
    expect(screen.getByText('cf-token-1')).toBeTruthy();
  });
});
