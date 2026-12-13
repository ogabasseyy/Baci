/** Never expose provider/schema errors or entered values in customer guidance. */
export function getOxygenFormCorrection(
  issues: readonly { path: readonly PropertyKey[] }[]
) {
  const section = issues[0]?.path[0];
  const rawField = issues[0]?.path[1];
  const field = typeof rawField === 'string' ? rawField : undefined;
  if (section === 'customer_bank_details')
    return {
      step: 1 as const,
      field,
      message: 'Please verify your bank account again before continuing.',
    };
  if (section === 'customer_employment_details') {
    if (field === 'name_of_employer')
      return {
        step: 2 as const,
        field,
        message: 'Please enter your employer name before continuing.',
      };
    return {
      step: 2 as const,
      field,
      message:
        'Please review your income and monthly payday before continuing.',
    };
  }
  if (field === 'date_of_birth')
    return {
      step: 0 as const,
      field,
      message:
        'Please enter a valid date of birth (you must be at least 18 years old).',
    };
  return {
    step: 0 as const,
    field,
    message:
      'Please review your identity and contact details before continuing.',
  };
}
