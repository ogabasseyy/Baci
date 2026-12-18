import { describe, expect, it } from 'vitest';
import { isValidOxygenEmployerName } from './employer-name-validation';
import { hasPositiveOxygenSalary } from './positive-salary';

describe('oxygen employment field validators', () => {
  it('requires strictly positive decimal salaries', () => {
    expect(hasPositiveOxygenSalary('0')).toBe(false);
    expect(hasPositiveOxygenSalary('0.00')).toBe(false);
    expect(hasPositiveOxygenSalary('000')).toBe(false);
    expect(hasPositiveOxygenSalary('250000.')).toBe(false);
    expect(hasPositiveOxygenSalary('0.50')).toBe(true);
    expect(hasPositiveOxygenSalary('250000')).toBe(true);
  });

  it('requires employer name only when employment status is EMPLOYED', () => {
    expect(isValidOxygenEmployerName('EMPLOYED', '')).toBe(false);
    expect(isValidOxygenEmployerName('EMPLOYED', '   ')).toBe(false);
    expect(isValidOxygenEmployerName('EMPLOYED', 'Acme Corp')).toBe(true);
    expect(isValidOxygenEmployerName('EMPLOYED', 'x'.repeat(151))).toBe(false);
    expect(isValidOxygenEmployerName('SELF_EMPLOYED', '')).toBe(true);
    expect(isValidOxygenEmployerName('UNEMPLOYED', '')).toBe(true);
    expect(isValidOxygenEmployerName('PENSIONER', '')).toBe(true);
  });
});
