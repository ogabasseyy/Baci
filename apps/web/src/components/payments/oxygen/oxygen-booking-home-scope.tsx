'use client';

import { createContext, type ReactNode, useContext, useState } from 'react';
import { OxygenWorkflowBookingAddress } from './OxygenBookingAddress';
import type { ResidentialAddress } from './oxygen-residential-address';

type HomeState = [
  ResidentialAddress | undefined,
  (address?: ResidentialAddress) => void,
];
const HomeContext = createContext<HomeState | null>(null);

export function OxygenBookingHomeScope({ children }: { children: ReactNode }) {
  const state = useState<ResidentialAddress>();
  return <HomeContext.Provider value={state}>{children}</HomeContext.Provider>;
}

export function useOxygenBookingHome(): HomeState {
  const shared = useContext(HomeContext);
  const local = useState<ResidentialAddress>();
  return shared ?? local;
}

/** Ask again on a reopened checkout before creating or resuming another quote. */
export function useOxygenAddressAction(workflowId: string | undefined) {
  const [address, confirm] = useOxygenBookingHome();
  const [pending, setPending] =
    useState<(address: ResidentialAddress) => void>();
  return {
    run(action: (address: ResidentialAddress) => void) {
      if (address) action(address);
      else setPending(() => action);
    },
    prompt:
      workflowId && pending ? (
        <div className="space-y-4">
          <OxygenWorkflowBookingAddress
            workflowId={workflowId}
            disabled={false}
            onConfirm={(value) => {
              confirm(value);
              setPending(undefined);
              pending(value);
            }}
          />
          <button
            type="button"
            className="min-h-11 text-sm font-semibold"
            onClick={() => setPending(undefined)}
          >
            Back to payment plans
          </button>
        </div>
      ) : null,
  };
}
