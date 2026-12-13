import {
  oxygenEligibilityExplanationHeader,
  oxygenPhoneHandoffHeader,
} from '@baci/shared/oxygen';
import { NextRequest } from 'next/server';
import { beforeEach, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  auth: vi.fn(),
  csrf: vi.fn(),
  rate: vi.fn(),
  connect: vi.fn(),
  perform: vi.fn(),
  snapshot: vi.fn(),
}));

vi.mock('@/lib/api-auth', () => ({ authenticateApiRequest: m.auth }));
vi.mock('@/lib/csrf', () => ({ checkCsrfProtection: m.csrf }));
vi.mock('@/lib/rate-limit', () => ({
  checkOxygenProviderRateLimit: m.rate,
}));
vi.mock('@/lib/payments/oxygen/runtime-connection', () => ({
  connectOxygenRuntime: m.connect,
}));
vi.mock('@/lib/payments/oxygen/runtime-service', () => ({
  performOxygenAction: m.perform,
  readOxygenSnapshot: m.snapshot,
}));
vi.mock('@/lib/payments/oxygen/restore-eligibility-recovery', () => ({
  restoreOxygenEligibilityRecovery: vi.fn(async (owned) => owned),
}));
vi.mock('@/lib/payments/oxygen/nin-retry-status', () => ({
  readOxygenNinRetryStatus: vi.fn(async () => null),
}));

import { GET, POST } from './route';

const workflowId = '60000000-0000-4000-8000-000000000001';
const explanation =
  'Insufficient bank statement period (minimum 3 months required).';

const snapshotFixture = {
  workflowId,
  version: 1,
  stage: 'eligibility_required',
  executionEnabled: true,
  pending: null,
  state: {
    eligibilityStatus: 'failed',
    eligibilityFailureExplanation: explanation,
  },
};

beforeEach(() => {
  vi.resetAllMocks();
  m.rate.mockReturnValue({ allowed: true });
  m.csrf.mockResolvedValue({ valid: true });
  m.auth.mockResolvedValue({ user: { id: 'user' }, supabase: {} });
  m.connect.mockReturnValue({
    worker: vi.fn(),
    provider: {},
    hosts: new Set(),
    phoneConfiguration: {
      environment: 'production',
      origin: 'https://usebaci.com',
      key: 'a'.repeat(64),
      hosts: new Set(['selfie.example']),
    },
  });
  m.perform.mockResolvedValue(snapshotFixture);
  m.snapshot.mockResolvedValue(snapshotFixture);
});

interface CompatibilityCase {
  name: string;
  headers: Record<string, string>;
  expectedExplanation?: string;
  expectedPhoneHandoff?: boolean;
}

const postCases: CompatibilityCase[] = [
  {
    name: 'legacy client without opt-in headers',
    headers: {},
    expectedExplanation: undefined,
    expectedPhoneHandoff: undefined,
  },
  {
    name: 'client opting into explanation header only',
    headers: { [oxygenEligibilityExplanationHeader]: '1' },
    expectedExplanation: explanation,
    expectedPhoneHandoff: undefined,
  },
  {
    name: 'client opting into phone handoff header only',
    headers: { [oxygenPhoneHandoffHeader]: '1' },
    expectedExplanation: undefined,
    expectedPhoneHandoff: true,
  },
  {
    name: 'client opting into both capability headers',
    headers: {
      [oxygenEligibilityExplanationHeader]: '1',
      [oxygenPhoneHandoffHeader]: '1',
    },
    expectedExplanation: explanation,
    expectedPhoneHandoff: true,
  },
];

it.each(
  postCases
)('gates POST capability fields independently for $name', async ({
  headers,
  expectedExplanation,
  expectedPhoneHandoff,
}) => {
  const response = await POST(
    new NextRequest('http://localhost/api/payments/oxygen/workflows/actions', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...headers,
      },
      body: JSON.stringify({
        workflowId,
        idempotencyKey: '60000000-0000-4000-8000-000000000002',
        version: 1,
        command: { action: 'refresh_eligibility' },
      }),
    })
  );

  expect(response.status).toBe(200);
  const body = await response.json();
  expect(body.state.eligibilityFailureExplanation).toBe(expectedExplanation);
  if (expectedPhoneHandoff === undefined) {
    expect('phoneHandoffAvailable' in body).toBe(false);
  } else {
    expect(body.phoneHandoffAvailable).toBe(expectedPhoneHandoff);
  }
});

const getCases: CompatibilityCase[] = [
  {
    name: 'legacy GET client without opt-in headers',
    headers: {},
    expectedExplanation: undefined,
    expectedPhoneHandoff: undefined,
  },
  {
    name: 'GET client opting into explanation header only',
    headers: { [oxygenEligibilityExplanationHeader]: '1' },
    expectedExplanation: explanation,
    expectedPhoneHandoff: undefined,
  },
  {
    name: 'GET client opting into phone handoff header only',
    headers: { [oxygenPhoneHandoffHeader]: '1' },
    expectedExplanation: undefined,
    expectedPhoneHandoff: true,
  },
];

it.each(
  getCases
)('gates GET capability fields independently for $name', async ({
  headers,
  expectedExplanation,
  expectedPhoneHandoff,
}) => {
  const response = await GET(
    new NextRequest(
      `http://localhost/api/payments/oxygen/workflows/actions?workflowId=${workflowId}`,
      {
        method: 'GET',
        headers,
      }
    )
  );

  expect(response.status).toBe(200);
  const body = await response.json();
  expect(body.state.eligibilityFailureExplanation).toBe(expectedExplanation);
  if (expectedPhoneHandoff === undefined) {
    expect('phoneHandoffAvailable' in body).toBe(false);
  } else {
    expect(body.phoneHandoffAvailable).toBe(expectedPhoneHandoff);
  }
});
