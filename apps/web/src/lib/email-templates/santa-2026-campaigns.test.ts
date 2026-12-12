import { describe, expect, it } from 'vitest';
import {
  generateSanta2026CountdownEmail,
  generateSanta2026FinalHoursEmail,
  generateSanta2026LaunchEmail,
  generateSanta2026NewCustomerIntroEmail,
  generateSanta2026NewYear2027Email,
  generateSanta2026VipWarmupEmail,
  SANTA_2026_CAMPAIGN_TEMPLATES,
} from './santa-2026-campaigns';
import {
  generateSantaNonOpenerResendEmail,
  generateSantaWishDeniedBnplFollowUpEmail,
  generateSantaWishGrantedFollowUpEmail,
} from './santa-2026-followups';

function assertCleanCampaignQa(email: {
  subject: string;
  previewText: string;
  html: string;
  text: string;
}) {
  const combined = `${email.subject}\n${email.previewText}\n${email.html}\n${email.text}`;
  expect(combined).not.toContain('$[FNAME');
  expect(combined).not.toContain('FNAME');
  expect(combined).not.toContain('{{');
  expect(combined).not.toContain('2024');
  expect(combined).not.toContain('2025');
  expect(email.html).toContain('Unsubscribe');
  expect(email.text).toContain('Unsubscribe:');
  expect(email.html).toContain('https://');
  expect(email.html).not.toContain('<img');
  expect(email.html).toContain('&#847;&zwnj;&nbsp;');
  expect(email.html).toContain('Big wishes.');
  expect(email.html).toContain('Santa price tags.');
  expect(email.html).toContain(
    '<meta name="color-scheme" content="light dark">'
  );
  expect(email.html).toContain('@media (prefers-color-scheme: dark)');
  expect(email.html).toContain('[data-ogsc]');
  expect(email.html).toContain('gmail-blend-screen');
  expect(email.html).toContain('dm-santa-tile');
  expect(email.html).toContain('linear-gradient(#D62027, #D62027)');
  expect(email.html).toContain('bgcolor="#FFF7EB"');
  expect(email.html).toContain('<!--[if mso]>');
  expect(Buffer.byteLength(email.html, 'utf8')).toBeLessThan(30 * 1024);
}

describe('Santa 2026 email campaigns', () => {
  it('renders all 6 staged Santa 2026 campaigns with V2 stamp assets and Gmail/Yahoo hardening', () => {
    const builders = [
      generateSanta2026VipWarmupEmail,
      generateSanta2026NewCustomerIntroEmail,
      generateSanta2026CountdownEmail,
      generateSanta2026LaunchEmail,
      generateSanta2026FinalHoursEmail,
      generateSanta2026NewYear2027Email,
    ];

    expect(SANTA_2026_CAMPAIGN_TEMPLATES).toHaveLength(6);

    for (const build of builders) {
      const result = build({ customerName: 'Ada' });
      assertCleanCampaignQa(result);
      expect(JSON.stringify(result)).not.toMatch(
        /December 31|Dec 31|Dec 22|Dec 29|—|&mdash;/i
      );
      expect(result.html).toContain('Ada');
      expect(result.text).toContain('Ada');
      expect(result.html).toContain('ga</span>');
      expect(result.html).toContain('bassey</span>');
      expect(result.html).not.toContain('>B<');
      expect(result.html).toContain('&rarr;');
    }

    const warmup = generateSanta2026VipWarmupEmail({
      customerName: 'Ada',
      storeUrl: 'https://ogabassey.com/',
    });
    expect(warmup.subject).toContain('what’s on your Christmas list?');
    expect(warmup.html).toContain(
      'Thank you for choosing Ogabassey this year.'
    );
    expect(warmup.html).toContain("Santa's SuperQuiz");
    expect(warmup.html).toContain('Free to enter');
    expect(warmup.html).toContain('no purchase');
    expect(warmup.html).toContain('href="https://ogabassey.com/santa-savings"');
    expect(warmup.html).toContain('https://ogabassey.com/quiz');
    expect(warmup.html).not.toContain('//quiz');
    expect(warmup.html).toContain('Savings Challenge');
    expect(warmup.html).toContain('AI Deal Maker');
    expect(warmup.html).toContain('30% Cheer Plan');
    expect(warmup.html).toContain('dm-glyph-bnpl');

    const newCustomer = generateSanta2026NewCustomerIntroEmail({
      customerName: 'Ada',
      storeUrl: 'https://ogabassey.com',
    });
    expect(newCustomer.html).toContain('1.3M+');
    expect(newCustomer.html).toContain('Ama Udofa');
    expect(newCustomer.html).toContain('Maraji');
    expect(newCustomer.html).toContain('100% yours');
    expect(newCustomer.html).toContain(
      'href="https://ogabassey.com/santa-savings"'
    );

    const newYear = generateSanta2026NewYear2027Email({ customerName: 'Ada' });
    expect(newYear.subject).toContain('2027');
    expect(newYear.html).toContain('2027');
    expect(newYear.html).toContain('&copy; 2027 Ogabassey');
    expect(newYear.html).toContain('Verified Warranty');
  });

  it('uses the tenant name in the New Year preview', () => {
    const email = generateSanta2026NewYear2027Email({
      brandName: 'Winter Store',
    });
    expect(email.previewText).toContain('Winter Store');
    expect(email.previewText).not.toContain('Ogabassey');
  });

  it('emits merge tokens when useMergeFields is enabled and falls back cleanly when omitted', () => {
    const fallback = generateSanta2026LaunchEmail();
    assertCleanCampaignQa(fallback);
    expect(fallback.html).toContain('there');

    const tokenized = generateSanta2026VipWarmupEmail({ useMergeFields: true });
    expect(tokenized.subject).toContain('{{first_name}}');
    expect(tokenized.html).toContain('{{first_name}}');
    expect(tokenized.html).toContain('href="{{unsubscribe_url}}"');
    expect(tokenized.text).toContain('Unsubscribe: {{unsubscribe_url}}');
  });

  it('escapes XSS and blocks unsafe URLs', () => {
    const malicious = generateSanta2026VipWarmupEmail({
      customerName: '<script>alert("xss")</script>',
      storeUrl: 'javascript:alert(1)',
    });
    expect(malicious.html).not.toContain('<script>');
    expect(malicious.html).toContain('&lt;script&gt;');
    expect(malicious.html).not.toContain('javascript:alert');
  });
});

describe('Santa 2026 smart behavioral follow-ups', () => {
  it('renders wish-granted with approved seal, BNPL fallback, and non-opener resend templates safely', () => {
    const granted = generateSantaWishGrantedFollowUpEmail({
      customerName: 'Tunde',
      productName: 'iPhone 15 Pro Max <256GB>',
      approvedPrice: 1_850_000,
      originalPrice: 2_050_000,
    });
    assertCleanCampaignQa(granted);
    expect(granted.html).not.toContain('<256GB>');
    expect(granted.html).toContain('&lt;256GB&gt;');
    expect(granted.subject).toContain('₦1,850,000');
    expect(granted.html).toContain('SANTA APPROVED');
    expect(granted.html).toContain('Save ₦200,000');
    expect(granted.html).toContain('Verified Warranty');

    const bnpl = generateSantaWishDeniedBnplFollowUpEmail({
      customerName: 'Chidi',
      productName: 'MacBook Air M2',
      sellingPrice: 1_500_000,
    });
    assertCleanCampaignQa(bnpl);
    expect(bnpl.subject).toContain('₦450,000');
    expect(bnpl.html).toContain('30%');

    const resend = generateSantaNonOpenerResendEmail({
      customerName: 'Amaka',
      freshSubject: 'Did you see Santa is live at Ogabassey?',
      campaignTitle: 'Santa 2026 Launch',
      headline: 'Santa Workshop is open through Dec 31',
      summary: 'Pick your gadget and budget directly on our site.',
    });
    assertCleanCampaignQa(resend);
    expect(resend.subject).toBe('Did you see Santa is live at Ogabassey?');
  });
});
