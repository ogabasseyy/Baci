// @vitest-environment node

import { describe, expect, it } from 'vitest';
import { MyCoverError } from './mycover-types';

describe('mycover-types', () => {
  it('constructs MyCoverError with name, status, message, and details', () => {
    const err = new MyCoverError('Rate limited', 429, { retryAfter: 5 });

    expect(err).toBeInstanceOf(Error);
    expect(err.name).toBe('MyCoverError');
    expect(err.message).toBe('Rate limited');
    expect(err.status).toBe(429);
    expect(err.details).toEqual({ retryAfter: 5 });
  });
});
