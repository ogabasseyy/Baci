import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/payments/oxygen/action-error-logging', () => ({
  logOxygenActionFailure: vi.fn(),
}));

import { logOxygenActionFailure } from '@/lib/payments/oxygen/action-error-logging';
import {
  oxygenActiveLoanCode,
  oxygenActiveLoanMessage,
  oxygenStatementRequiredCode,
  oxygenStatementRequiredMessage,
} from '@/lib/payments/oxygen/booking-rejection';
import {
  OxygenExistingBvnPreflightError,
  oxygenExistingBvnCode,
  oxygenExistingBvnMessage,
} from '@/lib/payments/oxygen/existing-bvn';
import { OxygenProviderFailure } from '@/lib/payments/oxygen/provider';
import {
  oxygenStatementLinkSentCode,
  oxygenStatementLinkSentMessage,
} from '@/lib/payments/oxygen/statement-linking';
import { mapOxygenActionFailureResponse } from './action-failure-response';

const headers = { 'Cache-Control': 'no-store' };

describe('mapOxygenActionFailureResponse', () => {
  it('maps existing BVN provider failures on selfie_link to 409 OXYGEN_EXISTING_BVN', async () => {
    const response = mapOxygenActionFailureResponse({
      action: 'selfie_link',
      workflowId: 'wf-1',
      failure: new OxygenProviderFailure('rejected', oxygenExistingBvnCode, {
        operation: 'selfie',
        httpStatus: 400,
        outcome: 'rejected',
        providerMessage: 'BVN already exists',
      }),
      headers,
    });

    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({
      code: oxygenExistingBvnCode,
      error: oxygenExistingBvnMessage,
    });
    expect(logOxygenActionFailure).toHaveBeenCalledWith(
      'selfie_link',
      'wf-1',
      expect.any(OxygenProviderFailure)
    );
  });

  it('includes dispatchState when OxygenExistingBvnPreflightError stops selfie_link pre-flight', async () => {
    const response = mapOxygenActionFailureResponse({
      action: 'selfie_link',
      workflowId: 'wf-1',
      failure: new OxygenExistingBvnPreflightError('not_dispatched'),
      headers,
    });

    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({
      code: oxygenExistingBvnCode,
      error: oxygenExistingBvnMessage,
      dispatchState: 'not_dispatched',
    });
  });

  it('maps statement linking and statement required rejections cleanly', async () => {
    const linkSent = mapOxygenActionFailureResponse({
      action: 'refresh_eligibility',
      workflowId: 'wf-1',
      failure: new OxygenProviderFailure(
        'rejected',
        oxygenStatementLinkSentCode
      ),
      headers,
    });
    expect(await linkSent.json()).toEqual({
      code: oxygenStatementLinkSentCode,
      error: oxygenStatementLinkSentMessage,
    });

    const statementReq = mapOxygenActionFailureResponse({
      action: 'approve_booking',
      workflowId: 'wf-1',
      failure: new OxygenProviderFailure(
        'rejected',
        oxygenStatementRequiredCode
      ),
      headers,
    });
    expect(await statementReq.json()).toEqual({
      code: oxygenStatementRequiredCode,
      error: oxygenStatementRequiredMessage,
    });

    const activeLoan = mapOxygenActionFailureResponse({
      action: 'start_application',
      workflowId: 'wf-1',
      failure: new OxygenProviderFailure('rejected', oxygenActiveLoanCode),
      headers,
    });
    expect(await activeLoan.json()).toEqual({
      code: oxygenActiveLoanCode,
      error: oxygenActiveLoanMessage,
    });
  });

  it('returns safe generic 409 error for unrecognized failures', async () => {
    const response = mapOxygenActionFailureResponse({
      action: 'start_application',
      workflowId: 'wf-1',
      failure: new Error('raw postgres error'),
      headers,
    });

    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({
      error:
        'Unable to confirm this step. Refresh the saved status before continuing.',
    });
  });
});
