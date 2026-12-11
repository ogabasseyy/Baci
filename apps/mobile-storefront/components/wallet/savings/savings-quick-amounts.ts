import { formatNgnCurrency } from '@/lib/format-ngn-currency';

export type QuickSavingsAmountChip = {
  amount: number;
  label: string;
  subtitle?: string;
};

const SANTA_DAILY_PRESETS = [10_000, 25_000, 50_000] as const;

export function getSantaTargetAmount(
  targetValue: number,
  santaTargetPercent?: number
): number | null {
  if (
    !santaTargetPercent ||
    !Number.isFinite(targetValue) ||
    !Number.isFinite(santaTargetPercent) ||
    targetValue <= 0 ||
    santaTargetPercent <= 0
  ) {
    return null;
  }
  // Match StartSavingsReviewContent's exact kobo ceiling calculation.
  return (
    Math.ceil((Math.round(targetValue * 100) * santaTargetPercent) / 100) / 100
  );
}

function parseIsoDayUtc(iso: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const utc = Date.UTC(year, month - 1, day);
  const check = new Date(utc);
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    return null;
  }
  return utc;
}

export function getInclusiveSavingsDays(
  startDate: string,
  maturityDate: string
): number | null {
  const startUtc = parseIsoDayUtc(startDate);
  const endUtc = parseIsoDayUtc(maturityDate);
  if (startUtc === null || endUtc === null || endUtc < startUtc) {
    return null;
  }
  const diffDays = Math.round((endUtc - startUtc) / (24 * 60 * 60 * 1000));
  return Math.max(1, diffDays + 1);
}

function roundUpFriendlyNaira(amount: number, maxAmount: number): number {
  const maxWhole = Math.floor(maxAmount);
  if (maxWhole <= 0) return 0;
  const rounded =
    amount >= 1000 ? Math.ceil(amount / 100) * 100 : Math.ceil(amount);
  return Math.min(maxWhole, Math.max(1, rounded));
}

export function getQuickSavingsAmounts({
  lumpSum,
  maturityDate,
  santaTargetPercent,
  startDate,
  targetValue,
}: {
  lumpSum: boolean;
  maturityDate: string;
  santaTargetPercent?: number;
  startDate: string;
  targetValue: number;
}): QuickSavingsAmountChip[] {
  const maxWholeTarget = Math.floor(targetValue);
  if (!Number.isFinite(targetValue) || maxWholeTarget <= 0) {
    return [];
  }

  const santaTarget = getSantaTargetAmount(targetValue, santaTargetPercent);

  if (lumpSum) {
    const chips: QuickSavingsAmountChip[] = [];
    if (santaTarget !== null && santaTarget < targetValue) {
      const wholeSantaTarget = Math.min(maxWholeTarget, Math.ceil(santaTarget));
      chips.push({
        amount: wholeSantaTarget,
        label: `${santaTargetPercent}% target`,
        subtitle: formatNgnCurrency(wholeSantaTarget),
      });
    } else if (maxWholeTarget >= 2000) {
      const half = Math.floor(maxWholeTarget / 2);
      chips.push({
        amount: half,
        label: '50% now',
        subtitle: formatNgnCurrency(half),
      });
    }
    if (
      !chips.some((chip) => chip.amount === maxWholeTarget) &&
      maxWholeTarget === targetValue
    ) {
      chips.push({
        amount: maxWholeTarget,
        label: 'Full price',
        subtitle: formatNgnCurrency(maxWholeTarget),
      });
    }
    return chips;
  }

  if (santaTarget === null || !santaTargetPercent) {
    return [];
  }

  const chips: QuickSavingsAmountChip[] = [];
  const days = getInclusiveSavingsDays(startDate, maturityDate);
  if (days !== null) {
    const dailyPace = roundUpFriendlyNaira(santaTarget / days, targetValue);
    if (dailyPace > 0) {
      chips.push({
        amount: dailyPace,
        label: `${formatNgnCurrency(dailyPace)}/day`,
        subtitle: `Hits ${santaTargetPercent}%`,
      });
    }
  }

  for (const preset of SANTA_DAILY_PRESETS) {
    if (chips.length >= 3) break;
    if (preset > maxWholeTarget) continue;
    if (chips.some((chip) => chip.amount === preset)) continue;
    chips.push({
      amount: preset,
      label: `${formatNgnCurrency(preset)}/day`,
    });
  }

  return chips;
}
