import { describe, expect, it } from 'vitest';
import { buildStoreInfoResponse } from './store-info';

describe('buildStoreInfoResponse', () => {
  it('defaults to general store overview with lifecycle and safety links', () => {
    const result = buildStoreInfoResponse();

    expect(result.structuredContent.topic).toBe('general');
    expect(result.structuredContent.message).toContain(
      'Ogabassey Services Limited'
    );
    expect(result.structuredContent.message).toContain(
      'https://ogabassey.com/repairs'
    );
    expect(result.structuredContent.message).toContain(
      'https://ogabassey.com/swap'
    );
    expect(result.structuredContent.message).toContain(
      'https://ogabassey.com/imei-check'
    );
    expect(result.structuredContent.message).toContain(
      'https://ogabassey.com/about'
    );
    expect(result.content).toEqual([
      { type: 'text', text: result.structuredContent.message },
    ]);
  });

  it('routes policy topics to current public pages without hard-coded promises', () => {
    for (const [topic, path] of [
      ['contact', 'contact'],
      ['shipping', 'shipping'],
      ['returns', 'returns'],
    ] as const) {
      const result = buildStoreInfoResponse(topic);
      expect(result.structuredContent.topic).toBe(topic);
      expect(result.structuredContent.message).toContain(
        `https://ogabassey.com/${path}`
      );
      expect(result.structuredContent.message).not.toMatch(
        /international|pay on delivery|within 24 hours/i
      );
    }
  });
});
