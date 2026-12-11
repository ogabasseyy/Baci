import { cleanup, renderHook } from '@testing-library/react';
import type { PropsWithChildren } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import type { OxygenRuntimeSnapshot } from '@/schemas/oxygen-runtime-view';
import {
  OxygenSelfieConfirmedContext,
  OxygenSelfieRenewalContext,
  OxygenSelfieSurfaceContext,
} from './OxygenPaymentSurfaceContext';
import { useOxygenSelfieHandoff } from './use-oxygen-selfie-handoff';

afterEach(cleanup);

const snapshot: OxygenRuntimeSnapshot = {
  workflowId: '60000000-0000-4000-8000-000000000001',
  stage: 'kyc_required',
  version: 1,
  environment: 'staging',
  executionEnabled: true,
  state: {
    validated: true,
    selfieUrl: 'https://staging.d1l1k5yxed9cvn.amplifyapp.com/?token=test',
  },
  approvalOtpReady: false,
  checkoutPhone: '',
  checkoutAddress: {},
  activationEnabled: false,
  settlementEnabled: false,
};

it('blocks hosted selfie handoff, renewal registration, and refresh_kyc for existing_bvn or blocked workflows', () => {
  const open = vi.fn();
  const submit = vi.fn();
  const refresh = vi.fn();
  let registered: unknown = null;
  const register = vi.fn((handler: unknown) => {
    registered = handler;
    return () => {
      if (registered === handler) registered = null;
    };
  });
  const wrapper = ({ children }: PropsWithChildren) => (
    <OxygenSelfieSurfaceContext.Provider value={open}>
      <OxygenSelfieRenewalContext.Provider value={register as never}>
        <OxygenSelfieConfirmedContext.Provider value={snapshot.workflowId}>
          {children}
        </OxygenSelfieConfirmedContext.Provider>
      </OxygenSelfieRenewalContext.Provider>
    </OxygenSelfieSurfaceContext.Provider>
  );

  const view = renderHook(
    ({ blocked, state }: { blocked: boolean; state: OxygenRuntimeSnapshot }) =>
      useOxygenSelfieHandoff(state, true, false, submit, refresh, blocked),
    {
      initialProps: {
        blocked: false,
        state: {
          ...snapshot,
          selfieBlock: 'existing_bvn',
        } as OxygenRuntimeSnapshot,
      },
      wrapper,
    }
  );

  expect(open).not.toHaveBeenCalled();
  expect(register).not.toHaveBeenCalled();
  expect(submit).not.toHaveBeenCalled();
  expect(view.result.current).toBe(false);

  view.rerender({ blocked: true, state: snapshot });
  expect(open).not.toHaveBeenCalled();
  expect(register).not.toHaveBeenCalled();
  expect(submit).not.toHaveBeenCalled();
  expect(view.result.current).toBe(false);
});
