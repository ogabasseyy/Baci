import type { OxygenRuntimeSnapshot } from '@baci/shared/oxygen';
import { trackEvent } from '@/services/analytics-core';
import { OxygenClientError } from '@/services/oxygen/errors';
import { oxygenFailureMetrics } from '@/services/oxygen/journey-events';
import type { OxygenWorkflowController } from '@/services/oxygen/workflow';
import {
  createTrackedOxygenController,
  deriveOxygenJourneyStage,
} from './use-oxygen-journey-telemetry';

jest.mock('@/services/analytics-core', () => ({
  trackEvent: jest.fn(),
}));

function makeSnapshot(
  stage: OxygenRuntimeSnapshot['stage'],
  state: Partial<OxygenRuntimeSnapshot['state']> = {}
): OxygenRuntimeSnapshot {
  return {
    workflowId: 'wf-1',
    version: 1,
    stage,
    executionEnabled: true,
    pending: null,
    state: {
      eligible: null,
      validated: false,
      paymentComplete: false,
      setupComplete: false,
      ...state,
    },
  } as OxygenRuntimeSnapshot;
}

describe('deriveOxygenJourneyStage', () => {
  it('derives form steps, hosted surfaces, and prebooking/booking stages', () => {
    expect(
      deriveOxygenJourneyStage(makeSnapshot('application_required'), {
        formStep: 0,
      })
    ).toBe('identity');
    expect(
      deriveOxygenJourneyStage(makeSnapshot('application_required'), {
        formStep: 1,
      })
    ).toBe('bank');
    expect(
      deriveOxygenJourneyStage(makeSnapshot('application_required'), {
        formStep: 2,
      })
    ).toBe('income');
    expect(
      deriveOxygenJourneyStage(makeSnapshot('kyc_required'), {
        hosted: 'selfie',
      })
    ).toBe('selfie');
    expect(deriveOxygenJourneyStage(makeSnapshot('booked'))).toBe('address');
    expect(deriveOxygenJourneyStage(makeSnapshot('approval_required'))).toBe(
      'offer'
    );
    expect(
      deriveOxygenJourneyStage(
        makeSnapshot('payment_required', { paymentComplete: false })
      )
    ).toBe('upfront_payment');
    expect(
      deriveOxygenJourneyStage(
        makeSnapshot('payment_required', { paymentComplete: true })
      )
    ).toBe('repayment_setup');
  });
});

describe('createTrackedOxygenController', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('emits action_started and action_response_received with post-action stage on success', async () => {
    const controller: OxygenWorkflowController = {
      getState: jest.fn(() => ({
        snapshot: makeSnapshot('booked'),
        busy: false,
        capabilities: null,
        error: null,
      })),
      subscribe: jest.fn(() => () => undefined),
      initialize: jest.fn(async () => undefined),
      refresh: jest.fn(async () => undefined),
      pollHostedStatus: jest.fn(async () => undefined),
      execute: jest.fn(async () => undefined),
      recover: jest.fn(async () => undefined),
      retireQueuedAddress: jest.fn(async () => undefined),
      retireQueuedPhone: jest.fn(async () => undefined),
      dispose: jest.fn(),
    };

    const tracked = createTrackedOxygenController('order-1', controller, {
      current: 'plan_required',
    });
    await tracked.execute({ action: 'refresh_kyc' }, undefined, {
      version: 2,
      bookingReference: 'bk-1',
    } as never);

    expect(controller.execute).toHaveBeenCalledWith(
      { action: 'refresh_kyc' },
      undefined,
      { version: 2, bookingReference: 'bk-1' }
    );

    expect(trackEvent).toHaveBeenNthCalledWith(
      1,
      'oxygen_application_action_started',
      {
        order_id: 'order-1',
        provider: 'oxygen',
        stage: 'plan_required',
        action: 'refresh_kyc',
      }
    );
    expect(trackEvent).toHaveBeenNthCalledWith(
      2,
      'oxygen_application_action_response_received',
      {
        order_id: 'order-1',
        provider: 'oxygen',
        stage: 'address',
        action: 'refresh_kyc',
      }
    );
  });

  it('emits action_unconfirmed when controller records an error instead of rejecting', async () => {
    const controller: OxygenWorkflowController = {
      getState: jest.fn(() => ({
        snapshot: makeSnapshot('plan_required'),
        busy: false,
        capabilities: null,
        error: new Error('offline') as never,
      })),
      subscribe: jest.fn(() => () => undefined),
      initialize: jest.fn(async () => undefined),
      refresh: jest.fn(async () => undefined),
      pollHostedStatus: jest.fn(async () => undefined),
      execute: jest.fn(async () => undefined),
      recover: jest.fn(async () => undefined),
      retireQueuedAddress: jest.fn(async () => undefined),
      retireQueuedPhone: jest.fn(async () => undefined),
      dispose: jest.fn(),
    };

    const tracked = createTrackedOxygenController('order-1', controller, {
      current: 'plan_required',
    });
    await tracked.execute({ action: 'refresh_eligibility' });

    expect(trackEvent).toHaveBeenNthCalledWith(
      2,
      'oxygen_application_action_unconfirmed',
      {
        duration_ms: expect.any(Number),
        error_code: 'unknown',
        http_status: null,
        is_timeout: false,
        order_id: 'order-1',
        provider: 'oxygen',
        stage: 'plan_required',
        action: 'refresh_eligibility',
      }
    );
  });
});
it('distinguishes a timed out check from a provider rejection without provider text', () => {
  const timeout = oxygenFailureMetrics(
    Date.now(),
    new OxygenClientError('eligibility_timeout', 409)
  );
  expect(timeout).toEqual({
    duration_ms: expect.any(Number),
    error_code: 'eligibility_timeout',
    http_status: 409,
    is_timeout: true,
  });
  const rejected = oxygenFailureMetrics(
    Date.now(),
    new OxygenClientError('provider_rejected', 409, 'unknown', 'private')
  );
  expect(rejected).toEqual({
    duration_ms: expect.any(Number),
    error_code: 'provider_rejected',
    http_status: 409,
    is_timeout: false,
  });
});
