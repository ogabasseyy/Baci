import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import {
  EmailDomainDnsRecordsCard,
  RegisterEmailDomainCard,
} from './email-domain-cards';

describe('email-domain-cards', () => {
  it('renders registration form and DNS records list', () => {
    render(
      <>
        <RegisterEmailDomainCard
          domainInput="ogabassey.com"
          submitting={false}
          actionError={null}
          hasExistingConfig={false}
          onDomainInputChange={vi.fn()}
          onSubmit={vi.fn()}
          onCancel={vi.fn()}
        />
        <EmailDomainDnsRecordsCard
          records={[
            {
              type: 'TXT',
              host: '_dmarc.ogabassey.com',
              value: 'v=DMARC1; p=quarantine',
            },
          ]}
          copiedKey={null}
          onCopy={vi.fn()}
        />
      </>
    );

    expect(
      screen.getByText('Register Custom Sending Domain')
    ).toBeInTheDocument();
    expect(screen.getByText('_dmarc.ogabassey.com')).toBeInTheDocument();
  });
});
