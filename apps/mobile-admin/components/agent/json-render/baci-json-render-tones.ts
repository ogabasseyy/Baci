import type { ThemeColors } from '@/constants/theme';

export type BaciBadgeTone =
  | 'neutral'
  | 'primary'
  | 'success'
  | 'warning'
  | 'error'
  | 'info';

export function resolveToneColors(
  colors: ThemeColors,
  tone: BaciBadgeTone | null | undefined
): { bg: string; fg: string } {
  switch (tone) {
    case 'primary':
      return { bg: colors.primaryLight, fg: colors.primary };
    case 'success':
      return { bg: colors.successLight, fg: colors.success };
    case 'warning':
      return { bg: colors.warningLight, fg: colors.warning };
    case 'error':
      return { bg: colors.errorLight, fg: colors.error };
    case 'info':
      return { bg: colors.infoLight, fg: colors.info };
    default:
      return { bg: colors.inputBg, fg: colors.textSecondary };
  }
}

export function resolvePaymentBadgeTone(status: string): BaciBadgeTone {
  const normalized = status.trim().toLowerCase();
  if (normalized === 'paid') return 'success';
  if (normalized === 'failed' || normalized === 'refunded') return 'error';
  return 'warning';
}

export function resolveTextToneColor(
  colors: ThemeColors,
  tone:
    | 'default'
    | 'muted'
    | 'primary'
    | 'success'
    | 'warning'
    | 'error'
    | null
    | undefined
): string {
  switch (tone) {
    case 'muted':
      return colors.textSecondary;
    case 'primary':
      return colors.primary;
    case 'success':
      return colors.success;
    case 'warning':
      return colors.warning;
    case 'error':
      return colors.error;
    default:
      return colors.text;
  }
}
