import { OXYGEN_SALARY_PATTERN } from './customer-constants';

/** Ensures salary matches Oxygen's decimal format and is strictly positive (`> 0`). */
export function hasPositiveOxygenSalary(value: string): boolean {
  if (!OXYGEN_SALARY_PATTERN.test(value)) return false;
  const amount = Number(value);
  return Number.isFinite(amount) && amount > 0;
}
