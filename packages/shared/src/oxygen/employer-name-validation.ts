import { OXYGEN_MAX_EMPLOYER_NAME_LENGTH } from './customer-constants';

/** Requires a non-blank employer name within bounds when employment status is `EMPLOYED`. */
export function isValidOxygenEmployerName(
  employmentStatus: string | undefined,
  employerName: string | undefined
): boolean {
  const value = employerName ?? '';
  if (value.length > OXYGEN_MAX_EMPLOYER_NAME_LENGTH) return false;
  return employmentStatus !== 'EMPLOYED' || value.trim().length > 0;
}
