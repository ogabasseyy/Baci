import { describe, expect, it } from 'vitest';
import { LIGHT_COLORS } from '@/constants/theme';
import {
  resolvePaymentBadgeTone,
  resolveTextToneColor,
  resolveToneColors,
} from './baci-json-render-tones';

describe('baci-json-render-tones', () => {
  it('resolves all badge tones and falls back to neutral colors for null/undefined', () => {
    expect(resolveToneColors(LIGHT_COLORS, 'primary')).toEqual({
      bg: LIGHT_COLORS.primaryLight,
      fg: LIGHT_COLORS.primary,
    });
    expect(resolveToneColors(LIGHT_COLORS, 'success')).toEqual({
      bg: LIGHT_COLORS.successLight,
      fg: LIGHT_COLORS.success,
    });
    expect(resolveToneColors(LIGHT_COLORS, 'warning')).toEqual({
      bg: LIGHT_COLORS.warningLight,
      fg: LIGHT_COLORS.warning,
    });
    expect(resolveToneColors(LIGHT_COLORS, 'error')).toEqual({
      bg: LIGHT_COLORS.errorLight,
      fg: LIGHT_COLORS.error,
    });
    expect(resolveToneColors(LIGHT_COLORS, 'info')).toEqual({
      bg: LIGHT_COLORS.infoLight,
      fg: LIGHT_COLORS.info,
    });
    expect(resolveToneColors(LIGHT_COLORS, undefined)).toEqual({
      bg: LIGHT_COLORS.inputBg,
      fg: LIGHT_COLORS.textSecondary,
    });
  });

  it('maps payment statuses to success, error, or warning tones', () => {
    expect(resolvePaymentBadgeTone(' PAID ')).toBe('success');
    expect(resolvePaymentBadgeTone('failed')).toBe('error');
    expect(resolvePaymentBadgeTone('refunded')).toBe('error');
    expect(resolvePaymentBadgeTone('unpaid')).toBe('warning');
  });

  it('resolves text tone colors with default fallback', () => {
    expect(resolveTextToneColor(LIGHT_COLORS, 'muted')).toBe(
      LIGHT_COLORS.textSecondary
    );
    expect(resolveTextToneColor(LIGHT_COLORS, 'error')).toBe(
      LIGHT_COLORS.error
    );
    expect(resolveTextToneColor(LIGHT_COLORS, null)).toBe(LIGHT_COLORS.text);
  });
});
