import {
  type BvnMismatchField,
  buildBvnSubmissionSignature,
  formatBvnMismatchFieldList,
} from '@baci/shared';

export { type BvnMismatchField, buildBvnSubmissionSignature };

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

  const multiFieldList = formatBvnMismatchFieldList(mismatchFields);
  if (multiFieldList) {
    return `The ${multiFieldList} do not match your BVN records.`;
  }

  return "The details you provided don't match BVN records.";
}
