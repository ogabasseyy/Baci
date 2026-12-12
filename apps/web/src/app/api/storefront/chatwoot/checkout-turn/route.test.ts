import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  stagingEnabled: vi.fn(() => true),
  checkCsrf: vi.fn(async () => ({ valid: true })),
  authenticate: vi.fn(async () => ({
    user: { id: 'user-1' },
    error: null,
  })),
  loadContext: vi.fn(async () => ({
    ok: true as const,
    binding: { websiteToken: 'tok' },
    state: { merchantId: 'm-1' },
    principal: { principalId: 'p-1' },
  })),
  verifyCapability: vi.fn(async () => ({ conversationId: 42 })),
  checkQuota: vi.fn(async () => ({ allowed: true })),
  generate: vi.fn(),
}));

vi.mock('@/config/oxygen-storefront-staging', () => ({
  isOxygenStorefrontStagingEnabled: mocks.stagingEnabled,
}));
vi.mock('@/lib/csrf', () => ({
  checkCsrfProtection: mocks.checkCsrf,
}));
vi.mock('@/lib/api-auth', () => ({
  authenticateApiRequest: mocks.authenticate,
}));
vi.mock('@/lib/chatwoot/cart-context', () => ({
  loadChatwootCartContext: mocks.loadContext,
}));
vi.mock('@/lib/chatwoot/commerce-context', () => ({
  verifyChatwootSessionCapability: mocks.verifyCapability,
}));
vi.mock('@/lib/cart/request-quota', () => ({
  checkCartQuota: mocks.checkQuota,
}));
vi.mock('@/app/api/chat/ogabassey-model-providers', () => ({
  getOgabasseyPreferredProviders: () => [{ name: 'openai:gpt-6-sol' }],
  OGABASSEY_MODEL_PROVIDER_OPTIONS: { openai: {} },
  buildOgabasseyOpenAIProviderOptions: () => ({}),
}));
vi.mock('@/ai/generate-object-with-chain', () => ({
  generateObjectWithChain: mocks.generate,
}));

import { POST } from './route';

function makeRequest(body: Record<string, unknown>) {
  return new NextRequest(
    'https://localhost/api/storefront/chatwoot/checkout-turn?merchantSlug=savings-synthetic',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }
  );
}

describe('POST /api/storefront/chatwoot/checkout-turn', () => {
  beforeEach(() => {
    vi.stubEnv('EKAETTE_CHATWOOT_CHECKOUT_ENABLED', 'true');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.clearAllMocks();
  });

  it('works outside staging when checkout is enabled and returns 404 when disabled', async () => {
    mocks.stagingEnabled.mockReturnValue(false);
    mocks.generate.mockResolvedValueOnce({
      object: { intent: 'confirm', selectedCode: null, reply: null },
    });
    const enabledRes = await POST(
      makeRequest({
        conversationId: 42,
        sessionToken: 'session-tok',
        step: 'confirm_payment',
        question: 'Would you like to make payment now?',
        answer: 'Yes, go ahead',
      })
    );
    expect(enabledRes.status).toBe(200);
    await expect(enabledRes.json()).resolves.toEqual({ intent: 'confirm' });

    vi.stubEnv('EKAETTE_CHATWOOT_CHECKOUT_ENABLED', 'false');
    const disabledRes = await POST(
      makeRequest({
        conversationId: 42,
        sessionToken: 'session-tok',
        step: 'confirm_payment',
        question: 'Would you like to make payment now?',
        answer: 'Yes, go ahead',
      })
    );
    expect(disabledRes.status).toBe(404);
  });

  it('passes the assistant question and shopper reply to the AI for natural understanding', async () => {
    mocks.generate.mockResolvedValueOnce({
      object: { intent: 'confirm', selectedCode: null, reply: null },
    });
    const res = await POST(
      makeRequest({
        conversationId: 42,
        sessionToken: 'session-tok',
        step: 'oxygen_consent',
        question: 'Do you agree to Oxygen Pay Small Small terms?',
        answer: 'yes, go ahead',
      })
    );
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({ intent: 'confirm' });
    expect(mocks.generate).toHaveBeenCalledWith(
      expect.objectContaining({
        messages: [
          {
            role: 'assistant',
            content: 'Do you agree to Oxygen Pay Small Small terms?',
          },
          { role: 'user', content: 'yes, go ahead' },
        ],
      })
    );
  });

  it('rejects the retired same_as_home step and rejects invented employer names', async () => {
    const retiredRes = await POST(
      makeRequest({
        conversationId: 42,
        sessionToken: 'session-tok',
        step: 'same_as_home',
        question: 'Is this delivery address also your home address?',
        answer: 'yes',
      })
    );
    expect(retiredRes.status).toBe(400);

    mocks.generate.mockResolvedValueOnce({
      object: {
        intent: 'confirm',
        extractedValue: 'A'.repeat(120),
        selectedCode: null,
        reply: null,
      },
    });
    const employerRes = await POST(
      makeRequest({
        conversationId: 42,
        sessionToken: 'session-tok',
        step: 'employer_name',
        question: 'What is your employer name?',
        answer: 'I work at a very long company name',
      })
    );
    expect(employerRes.status).toBe(200);
    await expect(employerRes.json()).resolves.toMatchObject({
      intent: 'unclear',
    });
  });

  it('resolves natural bank names to an exact option code', async () => {
    mocks.generate.mockResolvedValueOnce({
      object: { intent: 'select_option', selectedCode: '058', reply: null },
    });
    const res = await POST(
      makeRequest({
        conversationId: 42,
        sessionToken: 'session-tok',
        step: 'select_bank',
        question: 'Which bank do you receive your salary in?',
        answer: 'I use GTB',
        options: [
          { code: '058', name: 'Guaranty Trust Bank' },
          { code: '044', name: 'Access Bank' },
        ],
      })
    );
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({
      intent: 'select_option',
      selectedCode: '058',
    });
  });

  it.each([
    '0123456789',
    'my account number is 0123456789',
    '0123456789 please',
    '22234567890',
    'my BVN is 22234567890',
    'my phone is 08012345678',
  ])('rejects sensitive reply %s before it can reach the LLM', async (answer) => {
    const res = await POST(
      makeRequest({
        conversationId: 42,
        sessionToken: 'session-tok',
        step: 'account_number',
        question: 'What is your 10-digit account number?',
        answer,
      })
    );
    expect(res.status).toBe(400);
    expect(mocks.generate).not.toHaveBeenCalled();
  });

  it('answers side questions naturally on the account_number step when no digits are sent', async () => {
    mocks.generate.mockResolvedValueOnce({
      object: {
        intent: 'side_question',
        selectedCode: null,
        reply:
          'Yes, it is safe — I only use it to confirm your account name and never save the full number in chat.',
      },
    });
    const res = await POST(
      makeRequest({
        conversationId: 42,
        sessionToken: 'session-tok',
        step: 'account_number',
        question: 'What is your 10-digit Access Bank account number?',
        answer: 'Is my account number safe here?',
      })
    );
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({
      intent: 'side_question',
      reply:
        'Yes, it is safe - I only use it to confirm your account name and never save the full number in chat.',
    });
  });

  it.each([
    [
      'salary_day',
      'end of the month',
      { intent: 'confirm', extractedValue: '28' },
    ],
    [
      'salary_day',
      'either 12 or 25',
      { intent: 'confirm', extractedValue: '12' },
    ],
    ['salary_day', '32nd', { intent: 'confirm', extractedValue: '32' }],
    ['salary_amount', '450k', { intent: 'confirm', extractedValue: '45000' }],
    [
      'employer_name',
      'I work at Axle',
      { intent: 'confirm', extractedValue: 'Acme' },
    ],
    ['payment_mode', 'yes', { intent: 'confirm' }],
    [
      'payment_mode',
      'send it',
      { intent: 'select_option', selectedCode: 'wrong' },
    ],
    ['confirm_payment', 'What happens if I agree?', { intent: 'confirm' }],
    ['oxygen_consent', 'Is it safe?', { intent: 'confirm' }],
    ['email', 'never mind', { intent: 'confirm' }],
    ['select_bank', 'GTB', { intent: 'select_option', selectedCode: '058' }],
  ] as const)('rejects unsupported %s transitions for %s', async (step, answer, object) => {
    mocks.generate.mockResolvedValueOnce({ object });
    const res = await POST(
      makeRequest({
        conversationId: 42,
        sessionToken: 'tok',
        question: 'Continue?',
        answer,
        step,
        options: [{ name: 'Other', code: 'wrong' }],
      })
    );
    expect(await res.json()).toMatchObject({ intent: 'unclear' });
  });
  it.each([
    ['salary_amount', 'I earn ₦450,000 a month', '450000'],
    ['salary_amount', '1.2m', '1200000'],
    ['salary_day', 'usually the 21st', '21'],
    ['employer_name', 'I work at Axle', 'Axle'],
  ])('keeps only the supported %s value', async (step, answer, extractedValue) => {
    mocks.generate.mockResolvedValueOnce({
      object: { intent: 'confirm', selectedCode: 'wrong', extractedValue },
    });
    const res = await POST(
      makeRequest({
        conversationId: 42,
        sessionToken: 'tok',
        question: 'Continue?',
        answer,
        step,
      })
    );
    expect(await res.json()).toEqual({ intent: 'confirm', extractedValue });
  });
  it.each([
    'handoff',
    'side_question',
  ])('pauses checkout on %s without action fields', async (intent) => {
    mocks.generate.mockResolvedValueOnce({
      object: {
        intent,
        reply: 'Help — now',
        selectedCode: 'oxygen',
        extractedValue: '3',
      },
    });
    const res = await POST(
      makeRequest({
        conversationId: 42,
        sessionToken: 'tok',
        question: 'Continue?',
        answer: 'Can I get help?',
        step: 'confirm_payment',
      })
    );
    const result = await res.json();
    expect(result).toEqual({
      intent: 'side_question',
      reply: expect.any(String),
    });
    expect(result.reply).not.toContain('—');
    if (intent === 'handoff') expect(result.reply).toContain('contact');
  });
  it('rejects sensitive option data before calling the model', async () => {
    const res = await POST(
      makeRequest({
        conversationId: 42,
        sessionToken: 'tok',
        question: 'Your bank?',
        answer: 'First',
        step: 'select_bank',
        options: [{ code: '123', name: 'ada@example.com' }],
      })
    );
    expect(res.status).toBe(400);
    expect(mocks.generate).not.toHaveBeenCalled();
  });
});
