import { describe, expect, it } from 'vitest';
import { buildNewsletterWelcomeEmail } from './welcome-email';

describe('buildNewsletterWelcomeEmail', () => {
  it('escapes HTML in merchantName while building subject, HTML, and text content', () => {
    const result = buildNewsletterWelcomeEmail('Ogabassey <Tech & Deals>');
    expect(result.subject).toBe('Welcome to Ogabassey <Tech & Deals>!');
    expect(result.htmlContent).toContain('Ogabassey &lt;Tech &amp; Deals&gt;');
    expect(result.htmlContent).not.toContain('<Tech');
    expect(result.textContent).toContain(
      'Welcome to Ogabassey <Tech & Deals>!'
    );
  });
});
