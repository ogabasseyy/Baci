import {
  buildBvnSubmissionSignature as buildSharedBvnSubmissionSignature,
  formatBvnMismatchFieldList,
} from '@baci/shared';
import type { BvnFormValues } from '@/schemas/bvn-verification-form';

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

  const multiFieldList = formatBvnMismatchFieldList(mismatchFields);
  if (multiFieldList) {
    return `Your ${multiFieldList} don't match BVN records. Double-check your BVN details (including middle name and BVN-linked phone) before trying again.`;
  }

  return "The details don't match BVN records. Please check and try again.";
}

export function buildBvnSubmissionSignature(
  merchantId: string,
  values: BvnFormValues
): string {
  return buildSharedBvnSubmissionSignature({
    merchantId,
    bvn: values.bvn,
    firstName: values.firstName,
    middleName: values.middleName,
    lastName: values.lastName,
    dateOfBirth: values.dateOfBirth,
    mobileNo: values.mobileNo,
  });
}
