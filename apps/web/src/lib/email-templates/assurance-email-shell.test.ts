// @vitest-environment node

import { describe, expect, it } from 'vitest';
import { renderAssuranceEmailShell } from './assurance-email-shell';

describe('renderAssuranceEmailShell', () => {
  it('escapes user text, sanitizes unsafe URLs, and renders optional sections', () => {
    const html = renderAssuranceEmailShell({
      title: 'Action <Required>',
      subtitle: 'Policy Alert',
      accentGradient: 'linear-gradient(135deg, #2563eb 0%, #1d4ed8 100%)',
      ctaBackground: '#2563eb',
      cardBackground: '#eff6ff',
      cardBorder: '#bfdbfe',
      cardLabelColor: '#1e40af',
      customerName: '<script>alert(1)</script>',
      introText: 'Coverage detail for "device" & plan.',
      details: [
        { label: 'Policy ID', value: 'MCA-<123>', monospace: true },
        { label: 'Device', value: 'iPhone 16' },
      ],
      ctaLabel: 'Open <Hub>',
      ctaUrl: 'javascript:alert(1)',
      secondaryCtaLabel: 'View Certificate',
      secondaryCtaUrl: 'https://mycover.ai/cert.pdf',
      calloutText: 'Keep this receipt.',
      closingText: 'Thank you for choosing Ogabassey.',
      supportEmail: 'support@ogabassey.com',
    });

    expect(html).not.toContain('<script>alert(1)</script>');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).toContain('MCA-&lt;123&gt;');
    expect(html).not.toContain('javascript:alert(1)');
    expect(html).toContain('https://usebaci.com');
    expect(html).toContain('https://mycover.ai/cert.pdf');
    expect(html).toContain('Keep this receipt.');
    expect(html).toContain('Need help? Contact support@ogabassey.com');
  });
});
