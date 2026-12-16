import assert from 'node:assert/strict';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { Readable } from 'node:stream';
import { test } from 'node:test';
import { signBuilderOnboardingReceipt } from '../../src/lib/builder-connector/sign-builder-onboarding-receipt.ts';
import { verifyBuilderOnboardingIntent } from '../../src/lib/builder-connector/verify-builder-onboarding-intent.ts';
import { verifyBuilderOnboardingReceipt } from '../../src/lib/builder-connector/verify-builder-onboarding-receipt.ts';
import { createBuilderOnboarding } from './onboarding-receipt.ts';

const key = Buffer.alloc(32, 42).toString('base64url');
const state = Buffer.alloc(32, 12).toString('base64url');
const subject = '6dc54edf-9aaa-4fa2-8383-7233bab3e523';
const email = 'synthetic@example.com';
const clientId = 'chatgpt';
const issuer = 'https://builder-auth.usebaci.com';
const webOrigin = 'https://usebaci.com';
const authorizationUrl = 'https://example.supabase.co/auth/v1/oauth/authorize';
const enrollmentId = '0fa24b78-19d3-4eff-8cb5-02c388420362';
const notBefore = 1759999900000;
const receiptInput = {
  state,
  subject,
  email,
  clientId,
  enrollmentId,
  notBefore,
};

function fixture(selfService = false) {
  const transactions = new Map<string, unknown>();
  const onboarding = createBuilderOnboarding({
    selfService,
    key,
    email,
    enrollmentId,
    notBefore,
    issuer,
    webOrigin,
    storage: {
      async putOnboardingReceipt(marker, receipt, value) {
        const markerKey = `${marker}:${marker}`;
        const receiptKey = `${receipt}:${receipt}`;
        if (transactions.has(markerKey) || transactions.has(receiptKey))
          throw new Error('Duplicate');
        transactions.set(markerKey, true);
        transactions.set(receiptKey, value);
      },
      async takeTransaction(id, browser) {
        const storageKey = `${id}:${browser}`;
        const value = transactions.get(storageKey);
        transactions.delete(storageKey);
        return value;
      },
    },
  });
  async function post(receipt: string, headers = {}) {
    const req = Object.assign(Readable.from([JSON.stringify({ receipt })]), {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
    }) as unknown as IncomingMessage;
    let status: number | undefined;
    const res = {
      writeHead: (value: number) => {
        status = value;
      },
      end() {},
    } as unknown as ServerResponse;
    await onboarding.handleReceipt(req, res);
    return status;
  }
  return { ...onboarding, post };
}

test('signs a bounded intent for the web approval page with a distinct proof purpose', () => {
  const onboarding = fixture();
  const start = onboarding.createOnboardingStart({
    state,
    clientId,
    authorizationUrl,
  });
  assert.equal(start.origin, webOrigin);
  assert.equal(start.pathname, '/auth/builder-oauth/start');
  const intent = start.searchParams.get('intent') ?? '';
  assert.equal(
    verifyBuilderOnboardingIntent(intent, key).authorizationUrl,
    authorizationUrl
  );
  assert.equal(verifyBuilderOnboardingIntent(intent, key).notBefore, notBefore);
  assert.equal(
    verifyBuilderOnboardingIntent(intent, key).enrollmentId,
    enrollmentId
  );
  assert.throws(() => verifyBuilderOnboardingReceipt(intent, key));
  const receipt = signBuilderOnboardingReceipt(receiptInput, key);
  assert.throws(() => verifyBuilderOnboardingReceipt(receipt, `${key}=`));
  assert.throws(() => verifyBuilderOnboardingReceipt(`${receipt}=`, key));
  assert.throws(() =>
    verifyBuilderOnboardingReceipt(
      receipt,
      Buffer.alloc(32).toString('base64url')
    )
  );
  assert.throws(() => verifyBuilderOnboardingIntent(receipt, key));
});

test('claims only a valid, bound receipt once and rejects resubmission', async () => {
  const onboarding = fixture();
  const receipt = signBuilderOnboardingReceipt(receiptInput, key);
  assert.equal(await onboarding.post(receipt, { origin: webOrigin }), 400);
  assert.equal(await onboarding.post('x'.repeat(8192)), 400);
  assert.equal(
    await onboarding.post(
      signBuilderOnboardingReceipt(
        { ...receiptInput, email: 'other@example.com' },
        key
      )
    ),
    400
  );
  assert.equal(await onboarding.takeApprovedReceipt(receiptInput), false);
  for (const change of [
    { notBefore: notBefore - 1 },
    { enrollmentId: subject },
  ]) {
    assert.equal(
      await onboarding.post(
        signBuilderOnboardingReceipt({ ...receiptInput, ...change }, key)
      ),
      400
    );
  }
  const results = await Promise.all([
    onboarding.post(receipt),
    onboarding.post(receipt),
  ]);
  assert.equal(results.filter((status) => status === 204).length, 1);
  assert.equal(results.filter((status) => status === 400).length, 1);
  assert.equal(
    await onboarding.takeApprovedReceipt({
      ...receiptInput,
      subject: '00000000-0000-4000-8000-000000000009',
    }),
    false
  );
  assert.equal(
    await onboarding.takeApprovedReceipt({
      ...receiptInput,
      clientId: 'other',
    }),
    false
  );
  assert.equal(await onboarding.takeApprovedReceipt(receiptInput), true);
  assert.equal(await onboarding.takeApprovedReceipt(receiptInput), false);
  assert.equal(await onboarding.post(receipt), 400);
  assert.equal(await onboarding.takeApprovedReceipt(receiptInput), false);
});

test('rejects expired proofs even if the broker transaction is still present', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1760000000000 });
  const onboarding = fixture();
  const receipt = signBuilderOnboardingReceipt(receiptInput, key);
  assert.equal(await onboarding.post(receipt), 204);
  const { expiresAt, issuedAt } = verifyBuilderOnboardingReceipt(receipt, key);
  assert.equal(issuedAt, 1760000000000);
  assert.equal(expiresAt - issuedAt, 5 * 60_000);
  t.mock.timers.setTime(expiresAt);
  assert.throws(() => verifyBuilderOnboardingReceipt(receipt, key));
  assert.equal(await onboarding.takeApprovedReceipt(receiptInput), false);
});

test('allows the same enrolled actor to retry with a new OAuth state and approval', async () => {
  const onboarding = fixture();
  const first = signBuilderOnboardingReceipt(receiptInput, key);
  assert.equal(await onboarding.post(first), 204);
  assert.equal(await onboarding.takeApprovedReceipt(receiptInput), true);

  const retry = {
    ...receiptInput,
    state: Buffer.alloc(32, 43).toString('base64url'),
  };
  assert.equal(
    await onboarding.post(signBuilderOnboardingReceipt(retry, key)),
    204
  );
  assert.equal(await onboarding.takeApprovedReceipt(receiptInput), false);
  assert.equal(await onboarding.takeApprovedReceipt(retry), true);
});

test('self-service requires the verified subject email to match the signed receipt', async () => {
  const proof = { ...receiptInput, email: 'new@example.com' };
  for (const expected of [email, proof.email]) {
    const auth = fixture(true);
    assert.equal(
      await auth.post(signBuilderOnboardingReceipt(proof, key)),
      204
    );
    assert.equal(
      await auth.takeApprovedReceipt(proof, expected),
      expected === proof.email
    );
    assert.equal(await auth.takeApprovedReceipt(proof, expected), false);
  }
});
