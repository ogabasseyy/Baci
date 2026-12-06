export type BvnMismatchField = 'name' | 'date_of_birth' | 'mobile_number';

const MISMATCH_FIELD_LABELS: Record<BvnMismatchField, string> = {
  name: 'name',
  date_of_birth: 'date of birth',
  mobile_number: 'mobile number',
};

function joinListWithAnd(items: string[]): string {
  if (items.length === 0) return '';
  if (items.length === 1) return items[0];
  if (items.length === 2) return `${items[0]} and ${items[1]}`;
  return `${items.slice(0, -1).join(', ')}, and ${items[items.length - 1]}`;
}

export function getBvnMismatchMessage(
  mismatchFields?: BvnMismatchField[]
): string {
  if (mismatchFields?.length === 1) {
    if (mismatchFields[0] === 'mobile_number') {
      return 'The mobile number does not match the phone number linked to your BVN.';
    }
    if (mismatchFields[0] === 'date_of_birth') {
      return 'The date of birth does not match your BVN records.';
    }
    if (mismatchFields[0] === 'name') {
      return 'The name does not match your BVN records. Try adding your middle name if it appears on your BVN.';
    }
  }

  const labels = (mismatchFields ?? [])
    .map((field) => MISMATCH_FIELD_LABELS[field])
    .filter(Boolean);

  if (labels.length > 1) {
    return `The ${joinListWithAnd(labels)} do not match your BVN records.`;
  }

  return "The details you provided don't match BVN records.";
}

export function buildBvnSubmissionSignature(params: {
  merchantId?: string | null;
  bvn: string;
  firstName: string;
  middleName: string;
  lastName: string;
  dateOfBirth: string;
  mobileNo: string;
}): string {
  return JSON.stringify([
    params.merchantId ?? '',
    params.bvn,
    params.firstName.trim(),
    params.middleName.trim(),
    params.lastName.trim(),
    params.dateOfBirth,
    params.mobileNo.trim(),
  ]);
}
