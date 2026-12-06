export type BvnMismatchField = 'name' | 'date_of_birth' | 'mobile_number';

export interface BvnSubmissionSignatureParams {
  merchantId?: string | null;
  bvn: string;
  firstName: string;
  middleName?: string | null;
  lastName: string;
  dateOfBirth: string;
  mobileNo: string;
}

const MISMATCH_FIELD_LABELS: Record<BvnMismatchField, string> = {
  name: 'name',
  date_of_birth: 'date of birth',
  mobile_number: 'mobile number',
};

export function joinListWithAnd(items: readonly string[]): string {
  if (items.length === 0) return '';
  if (items.length === 1) return items[0];
  if (items.length === 2) return `${items[0]} and ${items[1]}`;
  return `${items.slice(0, -1).join(', ')}, and ${items[items.length - 1]}`;
}

export function formatBvnMismatchFieldList(
  mismatchFields?: readonly string[]
): string | null {
  const labels = (mismatchFields ?? [])
    .filter(
      (field): field is BvnMismatchField => field in MISMATCH_FIELD_LABELS
    )
    .map((field) => MISMATCH_FIELD_LABELS[field]);

  if (labels.length <= 1) return null;
  return joinListWithAnd(labels);
}

export function buildBvnSubmissionSignature(
  params: BvnSubmissionSignatureParams
): string {
  return JSON.stringify([
    params.merchantId ?? '',
    params.bvn.trim(),
    params.firstName.trim(),
    params.middleName?.trim() ?? '',
    params.lastName.trim(),
    params.dateOfBirth.trim(),
    params.mobileNo.trim(),
  ]);
}
