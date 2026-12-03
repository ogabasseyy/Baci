import { describe, expect, it } from 'vitest';
import { DARK_COLORS, SPACING } from '@/constants/theme';
import { paidOrderChangeInputStyle } from './paid-order-change-input-style';

describe('paidOrderChangeInputStyle', () => {
  it('uses the shared spacing and theme colors for the input contract', () => {
    expect(paidOrderChangeInputStyle(DARK_COLORS)).toEqual({
      minHeight: 44,
      borderRadius: 8,
      borderWidth: 1,
      borderColor: DARK_COLORS.border,
      color: DARK_COLORS.text,
      paddingHorizontal: SPACING.sm,
    });
  });
});
