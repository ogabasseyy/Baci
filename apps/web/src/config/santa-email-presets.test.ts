import { describe, expect, it } from 'vitest';
import { santaPresetIdSchema } from '@/schemas/email-campaigns';
import {
  getSantaPresetSegment,
  SANTA_PRESETS_SUMMARY,
} from './santa-email-presets';

describe('Santa email presets', () => {
  it('exposes every accepted preset exactly once with its configured audience', () => {
    expect(SANTA_PRESETS_SUMMARY.map(({ id }) => id).sort()).toEqual(
      [...santaPresetIdSchema.options].sort()
    );

    for (const id of santaPresetIdSchema.options) {
      const preset = SANTA_PRESETS_SUMMARY.find((entry) => entry.id === id);
      expect(preset?.segment).toBe(getSantaPresetSegment(id));
      expect(preset?.label).toBeTruthy();
    }
  });

  it('keeps the early waves and final reminder scoped to their audiences', () => {
    expect(getSantaPresetSegment('santa-2026-vip-warmup')).toBe(
      'recent_buyers_2026'
    );
    expect(getSantaPresetSegment('santa-2026-new-customer-intro')).toBe(
      'recent_buyers_2026'
    );
    expect(getSantaPresetSegment('santa-2026-final-hours')).toBe(
      'santa_wishers'
    );
  });
});

it('labels the two warm-ups as alternatives for the same paid buyers', () => {
  const options = SANTA_PRESETS_SUMMARY.filter(
    (p) => p.segment === 'recent_buyers_2026'
  );
  expect(options).toHaveLength(2);
  for (const option of options)
    expect(option.label).toContain('2026 paid buyers');
});
