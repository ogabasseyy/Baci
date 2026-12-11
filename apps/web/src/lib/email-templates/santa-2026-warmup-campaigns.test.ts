import { describe, expect, it } from 'vitest';
import {
  generateSanta2026NewCustomerIntroEmail,
  generateSanta2026VipWarmupEmail,
} from './santa-2026-warmup-campaigns';

describe('santa-2026-warmup-campaigns', () => {
  it('generates Returning Post-BF + Dec 13 Santa Savings Challenge email under 30KB', () => {
    const email = generateSanta2026VipWarmupEmail({
      customerName: 'Ada',
      storeUrl: 'https://ogabassey.com/',
    });
    expect(email.id).toBe('santa-2026-vip-warmup');
    expect(email.html).toContain('Black Friday deals came and went');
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
