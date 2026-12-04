import { StyleSheet } from 'react-native';
import type Colors from '@/constants/Colors';
import { RADIUS, SPACING, withAlpha } from '@/constants/Colors';

type OptionChipTheme = Pick<
  typeof Colors.light | typeof Colors.dark,
  'accent' | 'background' | 'border' | 'primary' | 'text'
>;

export const productOptionChipStyles = StyleSheet.create({
  chip: {
    alignItems: 'center',
    borderRadius: RADIUS.full,
    borderWidth: 1,
    justifyContent: 'center',
    minHeight: 44,
    paddingHorizontal: SPACING.md,
  },
});

export function getProductOptionChipColors(
  theme: OptionChipTheme,
  selected: boolean
) {
  return {
    surface: {
      backgroundColor: selected ? theme.text : withAlpha(theme.accent, 0.06),
      borderColor: selected ? theme.primary : theme.border,
    },
    label: selected ? theme.background : theme.text,
  };
}
