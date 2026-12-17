'use client';
import { BankRefunds } from './bank-refunds';
import { useEffect, useState } from 'react';
import { buildCsrfHeaders } from '@/lib/csrf';

const path = '/api/storefront/customer/wallet/refund-account';
type Status = {
  state: string;
  tail?: string;
  banks?: { name: string; code: string }[];
};

async function load(signal?: AbortSignal): Promise<Status> {
  const response = await fetch(path, { cache: 'no-store', signal });
  return response.ok ? response.json() : { state: 'disabled' };
}

export function RefundAccount() {
  const [status, setStatus] = useState<Status>({ state: 'disabled' });
  const [agreed, setAgreed] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    load(controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) setStatus(data);
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, []);
  if (status.state === 'disabled') return null;
  if (status.state !== 'available')
    return (
      <div className="rounded-2xl border bg-white p-4 text-sm" role="status">
        {status.state === 'verified'
          ? `Refund account ending in ${status.tail} verified.`
          : status.state === 'pending'
            ? 'Verification pending. Refresh to check your refund account.'
            : 'We could not confirm your refund account. Contact support before trying again.'}
        {status.state === 'verified' && <BankRefunds />}
      </div>
    );
  return (
    <details
      className="rounded-2xl border bg-white p-4 text-sm"
      id="refund-account"
    >
      <summary className="cursor-pointer font-semibold">
        Verify refund account
      </summary>
      <form
        autoComplete="off"
        className="ph-no-capture space-y-3 mt-3"
        onSubmit={async (event) => {
          event.preventDefault();
          if (busy || !agreed) return;
          setBusy(true);
          const form = event.currentTarget;
          const body = JSON.stringify({
            ...Object.fromEntries(new FormData(form)),
            consent: true,
          });
          form.reset();
          setAgreed(false);
          try {
            const response = await fetch(path, {
              method: 'POST',
              headers: buildCsrfHeaders({ 'Content-Type': 'application/json' }),
              body,
              cache: 'no-store',
              redirect: 'error',
            });
            setStatus(await response.json());
          } catch {
            setStatus({ state: 'unconfirmed' });
          } finally {
            setBusy(false);
          }
        }}
      >
        <p>
          Optional for refunds to a different bank account in your name. Enter
          the names on your BVN and the BVN you used for wallet setup.
        </p>
        <label className="block">
          Bank
          <select
            className="block w-full border p-2 rounded-lg"
            required
            name="bank"
            defaultValue=""
          >
            <option value="">Select your bank</option>
            {status.banks?.map((bank) => (
              <option key={bank.code} value={bank.code}>
                {bank.name}
              </option>
            ))}
          </select>
        </label>
        {(
          [
            ['First name', 'first', 0],
            ['Last name', 'last', 0],
            ['Account number', 'account', 10],
            ['BVN', 'bvn', 11],
          ] as const
        ).map(([label, key, length]) => (
          <label className="block" key={key}>
            {label}
            <input
              name={key}
              className="block w-full border p-2 rounded-lg ph-no-capture"
              type={key === 'bvn' ? 'password' : 'text'}
              required
              inputMode={length ? 'numeric' : 'text'}
              maxLength={length || 80}
              pattern={length ? `[0-9]{${length}}` : undefined}
              autoComplete="off"
            />
          </label>
        ))}
        <label className="flex gap-2">
          <input
            type="checkbox"
            checked={agreed}
            onChange={(event) => setAgreed(event.target.checked)}
          />
          I consent to sharing my name, email, BVN and bank details with
          Paystack to verify account ownership. This does not move money.
        </label>
        <button
          type="submit"
          disabled={busy || !agreed}
          className="rounded-xl bg-red-600 p-3 text-white disabled:opacity-50"
        >
          Verify account
        </button>
      </form>
    </details>
  );
}
