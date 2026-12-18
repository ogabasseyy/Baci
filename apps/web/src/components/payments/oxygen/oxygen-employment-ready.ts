import {
  hasPositiveOxygenSalary,
  isValidOxygenEmployerName,
} from '@baci/shared/oxygen';

export function isOxygenEmploymentReady(
  amount: string,
  day: string,
  employmentStatus?: string,
  employerName?: string
): boolean {
  const normalizedAmount = amount.replaceAll(',', '');
  return (
    hasPositiveOxygenSalary(normalizedAmount) &&
    Number(day) >= 1 &&
    Number(day) <= 31 &&
    (employmentStatus === undefined ||
      isValidOxygenEmployerName(employmentStatus, employerName))
  );
}
