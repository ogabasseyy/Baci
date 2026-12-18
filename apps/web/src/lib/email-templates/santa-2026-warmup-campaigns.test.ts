import { describe, expect, it } from 'vitest';
import {
  generateSanta2026NewCustomerIntroEmail,
  generateSanta2026VipWarmupEmail,
} from './santa-2026-warmup-campaigns';

describe('santa-2026-warmup-campaigns', () => {
  it('personalizes the buyer invitation and distinguishes workshop dates from wish day', () => {
    const email = generateSanta2026VipWarmupEmail({
      customerName: 'Ada',
      storeUrl: 'https://ogabassey.com/',
    });
    expect(email.id).toBe('santa-2026-vip-warmup');
    expect(email.text).toContain('Hi Ada,');
    expect(email.text).toContain('December 13 to 25');
    expect(email.text).toContain('December 25');
    expect(email.html).toContain('Bassey from Ogabassey');
    expect(
      email.subject + email.previewText + email.html + email.text
    ).not.toMatch(
      /\u2014|&mdash;|&#8212;|Black Friday|Dec 22|Dec 20|Dec 13&ndash;31/
    );
    expect(
      generateSanta2026VipWarmupEmail({ brandName: 'Another Shop' }).text
    ).not.toContain('Bassey from Ogabassey');
    expect(email.html).toContain('Thank you for choosing Ogabassey this year.');
    expect(email.html).toContain('https://ogabassey.com/santa-savings');
    expect(email.html).toContain('https://ogabassey.com/quiz');
    expect(email.html).toContain('100% yours');
    expect(email.html).not.toContain('<img');
    expect(Buffer.byteLength(email.html, 'utf8')).toBeLessThan(30 * 1024);
  });

  it('generates New-2026 Customer Intro email with 1.3M+ creator social proof and 100% savings guarantee', () => {
    const email = generateSanta2026NewCustomerIntroEmail({
      customerName: 'Bassey',
      storeUrl: 'https://ogabassey.com',
    });
    expect(email.id).toBe('santa-2026-new-customer-intro');
    expect(email.html).toContain('1.3M+');
    expect(email.html).toContain('Ama Udofa');
    expect(email.html).toContain('Maraji');
    expect(email.html).toContain('100% yours');
    expect(email.html).toContain('https://ogabassey.com/santa-savings');
    expect(email.html).not.toContain('<img');
    expect(Buffer.byteLength(email.html, 'utf8')).toBeLessThan(30 * 1024);
  });
});
