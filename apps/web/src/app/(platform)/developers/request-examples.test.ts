import { describe, expect, it } from 'vitest';
import { orderSchema } from '@/schemas/partner-order-submission';
import { buildRequest, examples } from './request-examples';

describe('request examples', () => {
  it('keeps the two payment contracts separate', () => {
    for (const name of ['orders', 'prepaid'] as const)
      expect(orderSchema.safeParse(examples[name].body).success).toBe(true);
  });
  it('generates all six partner operations with scoped credentials', () => {
    for (const entry of Object.values(examples)) {
      for (const lang of ['cURL', 'JavaScript', 'Python'] as const) {
        const code = buildRequest(entry, lang);
        expect(code).toContain(entry.token);
        expect(code).toContain(entry.path);
        expect(code.includes('Idempotency-Key')).toBe(entry.key);
        expect(code).not.toContain('ogabassey.com');
      }
    }
  });
});
