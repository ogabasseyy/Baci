import type { TextStyle } from 'react-native';
import { SPACING, type ThemeColors } from '@/constants/theme';

export function paidOrderChangeInputStyle(colors: ThemeColors): TextStyle {
  return {
    minHeight: SPACING.touchTarget,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    color: colors.text,
    backgroundColor: colors.backgroundLight,
    fontSize: 16,
    paddingHorizontal: SPACING.md,
  };
}
