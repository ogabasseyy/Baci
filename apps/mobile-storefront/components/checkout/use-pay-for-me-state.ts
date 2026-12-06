import { isValidOptionalPayerEmail } from '@baci/shared/lib';
import { useState } from 'react';

export interface MobilePayForMeDetails {
  name: string;
  email: string;
  note: string;
}

export const INITIAL_PAY_FOR_ME_DETAILS: MobilePayForMeDetails = {
  name: '',
  email: '',
  note: '',
};

export function usePayForMeState() {
  const [payForMeDetails, setPayForMeDetails] = useState<MobilePayForMeDetails>(
    INITIAL_PAY_FOR_ME_DETAILS
  );
  const isPayForMeValid = isValidOptionalPayerEmail(payForMeDetails.email);

  return {
    payForMeDetails,
    setPayForMeDetails,
    isPayForMeValid,
  };
}
