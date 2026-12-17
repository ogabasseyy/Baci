'use client';
import { useEffect, useState } from 'react';
import { OGABASSEY_SUPPORT_EMAIL } from '@/config/ogabassey';
import { shareMessage } from '@/lib/share-earn';
import { createClient } from '@/lib/supabase/client';

interface Account {
  handle: string | null;
  gifts: number;
  pending: number;
  held: number;
  available: number;
  requested: number;
  paid: number;
}
const money = new Intl.NumberFormat('en-NG', {
  style: 'currency',
  currency: 'NGN',
  minimumFractionDigits: 0,
});
async function account(
  merchant: string,
  action: string,
  handle?: string
): Promise<Account | null> {
  const { data, error } = await createClient().rpc('share_account', {
    p_merchant: merchant,
    p_action: action,
    p_handle: handle ?? null,
  });
  if (error) throw new Error(error.message);
  return data;
}
export function ShareEarn({ merchant }: { merchant: string }) {
  const [details, setDetails] = useState<Account | null>(null);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  useEffect(() => {
    let active = true;
    account(merchant, 'read')
      .then((data) => {
        if (active) setDetails(data);
      })
      .catch(() => {
        if (active) setMessage('Could not load commissions. Refresh to retry.');
      });
    return () => {
      active = false;
    };
  }, [merchant]);
  async function submit(action: 'claim' | 'request') {
    setBusy(true);
    try {
      const next = await account(
        merchant,
        action,
        action === 'claim' ? name : undefined
      );
      if (!next?.handle) throw new Error('Missing account');
      setDetails(next);
      setMessage(
        action === 'claim'
          ? 'Your code is ready to share.'
          : 'Payout requested. Our team will review your commissions before payment.'
      );
    } catch (error) {
      setMessage(
        error instanceof Error && error.message.includes('unavailable_handle')
          ? 'That name is unavailable. Try another.'
          : 'Could not complete your request. Refresh and try again.'
      );
    } finally {
      setBusy(false);
    }
  }
  if (!details && !message) return null;
  const text = details?.handle ? shareMessage(details.handle) : '';
  return (
    <section
      className="rounded-3xl border bg-white p-6 space-y-4"
      aria-label="Share and earn"
    >
      <h2 className="text-xl font-bold">Share &amp; Earn</h2>
      {details && (
        <>
          <p className="text-sm">
            Give friends a free accessory on eligible orders and earn a
            commission.
          </p>
          {details.handle ? (
            <>
              <div className="text-2xl font-bold text-red-600 break-all">
                @{details.handle}
              </div>
              <div className="flex gap-4 flex-wrap">
                <a
                  className="font-semibold underline"
                  href={`https://wa.me/?text=${encodeURIComponent(text)}`}
                  target="_blank"
                  rel="noreferrer"
                >
                  Share on WhatsApp
                </a>
                <button
                  type="button"
                  className="underline"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(text);
                      setMessage('Message and link copied.');
                    } catch {
                      setMessage(text);
                    }
                  }}
                >
                  Copy invite
                </button>
              </div>
              <p>{details.gifts} qualifying orders</p>
              <dl className="space-y-1">
                {(
                  ['pending', 'held', 'available', 'requested', 'paid'] as const
                ).map((key) => (
                  <div key={key} className="flex justify-between">
                    <dt className="capitalize">{key}</dt>
                    <dd>{money.format(details[key])}</dd>
                  </div>
                ))}
              </dl>
              <p className="text-sm">
                Commissions become eligible 14 days after delivery. Open returns
                pause payment. Minimum payout ₦5,000. No wallet deposit
                required.
              </p>
              <button
                type="button"
                disabled={busy || details.available < 5000}
                onClick={() => submit('request')}
                className="rounded-xl bg-red-600 text-white p-3 disabled:opacity-50"
              >
                Request payout
              </button>
            </>
          ) : (
            <form
              className="space-y-2"
              onSubmit={(e) => {
                e.preventDefault();
                submit('claim');
              }}
            >
              <label className="block">
                Choose a permanent code
                <input
                  className="block border rounded-lg p-2 w-full"
                  value={name}
                  placeholder="BIGTUNDE"
                  required
                  pattern="[A-Za-z][A-Za-z0-9_]{2,17}"
                  maxLength={18}
                  onChange={(e) => setName(e.target.value.toUpperCase())}
                />
              </label>
              <p className="text-xs">
                Start with a letter. Use 3–18 letters, numbers or underscores.
              </p>
              <button
                type="submit"
                disabled={busy}
                className="bg-red-600 text-white p-3 rounded-xl"
              >
                Claim my code
              </button>
            </form>
          )}
          <a className="text-sm underline" href="/terms#share-earn">
            Gift and commission terms
          </a>
        </>
      )}
      <p role="status" className="text-sm break-words">
        {message}
      </p>
    </section>
  );
}

export function RefundRequest({ merchant }: { merchant: string }) {
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  return (
    <details className="rounded-2xl border bg-white p-4 text-sm">
      <summary className="cursor-pointer font-semibold">
        Refund a payment
      </summary>
      <form
        className="space-y-3 mt-3"
        onSubmit={async (event) => {
          event.preventDefault();
          const form = new FormData(event.currentTarget);
          setBusy(true);
          setStatus('');
          try {
            const { data, error } = await createClient().rpc(
              'request_order_refund',
              {
                p_merchant: merchant,
                p_order: form.get('order'),
                p_reason: form.get('reason'),
              }
            );
            if (error || !data) throw new Error();
            setStatus(
              'Refund request submitted for review. No payment has been reversed yet.'
            );
          } catch {
            setStatus(
              `Check the paid order number or contact ${OGABASSEY_SUPPORT_EMAIL}.`
            );
          } finally {
            setBusy(false);
          }
        }}
      >
        <label className="block">
          Order number
          <input
            name="order"
            required
            maxLength={80}
            className="block w-full p-2 border rounded-lg"
          />
        </label>
        <label className="block">
          Reason
          <select
            name="reason"
            defaultValue="other"
            className="block w-full p-2 border rounded-lg"
          >
            <option value="defective">Defective item</option>
            <option value="wrong_item">Wrong item</option>
            <option value="not_as_described">
              Item differs from description
            </option>
            <option value="damaged_in_transit">Damaged in transit</option>
            <option value="other">Other</option>
          </select>
        </label>
        <p>
          Include any complimentary accessory with your return. Contact support
          before sending the order back.
        </p>
        <button
          type="submit"
          disabled={busy}
          className="font-semibold underline"
        >
          Request refund
        </button>
        <p role="status">{status}</p>
      </form>
    </details>
  );
}
