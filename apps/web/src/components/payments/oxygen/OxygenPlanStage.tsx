'use client';

import type { OxygenRuntimeSnapshot } from '@/schemas/oxygen-runtime-view';
import { OxygenWorkflowBookingAddress } from './OxygenBookingAddress';
import { OxygenPlanRequired } from './OxygenPlanRequired';
import type { SubmitOxygenForm } from './OxygenVerificationForms';
import {
  bookingHomeAddress,
  type ResidentialAddress,
} from './oxygen-residential-address';

export function OxygenPlanStage({
  snapshot,
  address,
  onAddressChange,
  productAmount,
  disabled,
  submit,
}: {
  snapshot: OxygenRuntimeSnapshot;
  address?: ResidentialAddress;
  onAddressChange: (address?: ResidentialAddress) => void;
  productAmount?: number;
  disabled: boolean;
  submit: SubmitOxygenForm;
}) {
  const state = snapshot.state;
  const plan = { state, productAmount, disabled, submit };
  if (!state.offers?.length) return <OxygenPlanRequired {...plan} />;
  if (!address)
    return (
      <OxygenWorkflowBookingAddress
        workflowId={snapshot.workflowId}
        disabled={disabled}
        onConfirm={onAddressChange}
      />
    );
  return (
    <>
      <button
        type="button"
        className="min-h-11 text-sm font-semibold text-store-primary"
        disabled={disabled}
        onClick={() => onAddressChange()}
      >
        Change home address
      </button>
      <OxygenPlanRequired
        {...plan}
        submit={(command, ...options) =>
          submit(
            command.action === 'book'
              ? { ...command, homeAddress: bookingHomeAddress(address) }
              : command,
            ...options
          )
        }
      />
    </>
  );
}
