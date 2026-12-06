import type { BvnFormValues } from '@/schemas/bvn-verification-form';

const MISMATCH_FIELD_LABELS: Record<string, string> = {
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

export function formatBvnMismatchMessage(mismatchFields?: string[]): string {
  if (mismatchFields?.length === 1) {
    if (mismatchFields[0] === 'name') {
      return "Your name doesn't match BVN records. Include your middle name if it appears on your BVN.";
    }
    if (mismatchFields[0] === 'date_of_birth') {
      return "Your date of birth doesn't match BVN records. Please check and try again.";
    }
    if (mismatchFields[0] === 'mobile_number') {
      return "Your mobile number doesn't match the phone number linked to your BVN.";
    }
  }

  const labels = (mismatchFields ?? [])
    .map((field) => MISMATCH_FIELD_LABELS[field])
    .filter((label): label is string => Boolean(label));

  if (labels.length > 1) {
    return `Your ${joinListWithAnd(labels)} don't match BVN records. Double-check your BVN details (including middle name and BVN-linked phone) before trying again.`;
  }

  return "The details don't match BVN records. Please check and try again.";
}

export function buildBvnSubmissionSignature(
  merchantId: string,
  values: BvnFormValues
): string {
  return JSON.stringify([
    merchantId,
    values.bvn.trim(),
    values.firstName.trim(),
    values.middleName?.trim() ?? '',
    values.lastName.trim(),
    values.dateOfBirth.trim(),
    values.mobileNo.trim(),
  ]);
}
