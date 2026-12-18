import { beforeEach, describe, expect, it } from 'vitest';
import {
  classifyThrownTransportError,
  getMerchantClassificationBreaker,
  resetBlogClassificationsCircuitBreaker,
} from './blog-classification-breaker';

describe('blog-classification-breaker', () => {
  beforeEach(() => {
    resetBlogClassificationsCircuitBreaker();
  });

  it('classifies transport and timeout throws while ignoring deterministic errors', () => {
    expect(
      classifyThrownTransportError(
        new DOMException('timed out', 'TimeoutError')
      )
    ).toBe('timeout');
    expect(
      classifyThrownTransportError(new DOMException('aborted', 'AbortError'))
    ).toBe('timeout');
    expect(
      classifyThrownTransportError(
        Object.assign(new Error('connect timeout'), {
          code: 'UND_ERR_CONNECT_TIMEOUT',
        })
      )
    ).toBe('timeout');
    expect(classifyThrownTransportError(new TypeError('fetch failed'))).toBe(
      'fetch-error'
    );
    expect(
      classifyThrownTransportError(
        Object.assign(new TypeError('network'), {
          cause: { code: 'ECONNRESET' },
        })
      )
    ).toBe('fetch-error');

    expect(
      classifyThrownTransportError(
        new Error('Missing NEXT_PUBLIC_SUPABASE_URL')
      )
    ).toBeNull();
    expect(
      classifyThrownTransportError(new TypeError('Cannot read properties'))
    ).toBeNull();
    expect(classifyThrownTransportError('non-error')).toBeNull();
  });

  it('preserves unexpired open breakers across capacity eviction and resets cleanly', () => {
    const now = Date.now();
    for (let i = 0; i < 500; i += 1) {
      const b = getMerchantClassificationBreaker(`m-${i}`);
      for (let f = 0; f < 5; f += 1) {
        b.recordFailure(now);
      }
    }

    const overflow = getMerchantClassificationBreaker('m-overflow');
    expect(overflow.isOpen(now)).toBe(false);
    expect(getMerchantClassificationBreaker('m-0').isOpen(now)).toBe(true);

    resetBlogClassificationsCircuitBreaker();
    expect(getMerchantClassificationBreaker('m-0').isOpen(now)).toBe(false);
  });
});
