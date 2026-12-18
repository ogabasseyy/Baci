// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { DnsVerificationRecordsAlert } from './dns-verification-records-alert';

describe('DnsVerificationRecordsAlert', () => {
  it('renders single and multiple DNS records, copies record values, and triggers refresh', () => {
    const onCopy = vi.fn();
    const onRefresh = vi.fn();

    const { rerender } = render(
      <DnsVerificationRecordsAlert
        isRefreshing={false}
        onCopy={onCopy}
        onRefresh={onRefresh}
        onboardingState={{
          domain: 'shop.example.com',
          lifecycleState: 'provisioning',
          verificationRecords: [
            {
              name: 'shop.example.com',
              purpose: 'routing',
              status: 'pending',
              type: 'CNAME',
              value: 'customers.usebaci.com',
            },
          ],
        }}
      />
    );

    expect(
      screen.getByText('DNS Verification for shop.example.com')
    ).toBeTruthy();
    expect(screen.getByText('Provisioning')).toBeTruthy();
    expect(screen.getByText('customers.usebaci.com')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Copy value' }));
    expect(onCopy).toHaveBeenCalledWith('customers.usebaci.com');

    fireEvent.click(
      screen.getByRole('button', { name: 'Refresh DNS Records' })
    );
    expect(onRefresh).toHaveBeenCalledWith('shop.example.com');

    rerender(
      <DnsVerificationRecordsAlert
        isRefreshing={false}
        onCopy={onCopy}
        onRefresh={onRefresh}
        onboardingState={{
          domain: 'shop.example.com',
          lifecycleState: 'pending_verification',
          verificationRecords: [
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
          ],
        }}
      />
    );

    expect(screen.getByText('Pending DNS Verification')).toBeTruthy();
    expect(screen.getByText('cf-token-1')).toBeTruthy();
  });

  it('disables the refresh button while refreshing', () => {
    const onRefresh = vi.fn();
    render(
      <DnsVerificationRecordsAlert
        isRefreshing
        onCopy={vi.fn()}
        onRefresh={onRefresh}
        onboardingState={{
          domain: 'shop.example.com',
          lifecycleState: 'provisioning',
          verificationRecords: [
            {
              name: 'shop.example.com',
              purpose: 'routing',
              status: 'pending',
              type: 'CNAME',
              value: 'customers.usebaci.com',
            },
          ],
        }}
      />
    );

    const refreshButton = screen.getByRole('button', {
      name: 'Refresh DNS Records',
    }) as HTMLButtonElement;
    expect(refreshButton.disabled).toBe(true);
    fireEvent.click(refreshButton);
    expect(onRefresh).not.toHaveBeenCalled();
  });
});
