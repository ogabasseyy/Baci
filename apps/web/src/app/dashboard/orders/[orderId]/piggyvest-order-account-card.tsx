'use client';

import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { OGABASSEY_MERCHANT_ID } from '@/config/ogabassey';
import { useMerchantSafe } from '@/hooks/merchant/merchant-context';
import { buildCsrfHeaders } from '@/lib/csrf';

const POLL_INTERVAL_MS = 3000;
const POLL_MAX_MS = 60_000;
const UNPAID_STATUSES = new Set(['Unpaid', 'Pending', 'Partially Paid']);

interface AccountDetails {
  account_name: string | null;
  account_number: string;
  bank_name: string | null;
  expires_at: string;
}

type Phase =
  | { kind: 'idle' }
  | { kind: 'preparing' }
  | { kind: 'ready'; account: AccountDetails }
  | { kind: 'expired'; account: AccountDetails }
  | { kind: 'received' }
  | { kind: 'error'; message: string };

const GENERIC_ERROR =
  'We could not get an account number. Please try again shortly.';

function readAccount(body: unknown): AccountDetails | null {
  const value = body as Partial<AccountDetails> & { status?: string };
  return value?.status === 'active' && value.account_number
    ? (value as AccountDetails)
    : null;
}

function isReceived(body: unknown): boolean {
  return (body as { status?: string } | null)?.status === 'received';
}

async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

export function PiggyvestOrderAccountCard({
  orderId,
  paymentStatus,
}: {
  orderId: string;
  paymentStatus: string;
}) {
  const merchantId = useMerchantSafe()?.merchant?.id;
  const [phase, setPhase] = useState<Phase>({ kind: 'idle' });
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      if (timer.current) clearTimeout(timer.current);
    };
  }, []);

  // A shown number stops being payable at its expiry: switch to the
  // "get a new number" state without waiting for a reload.
  useEffect(() => {
    if (phase.kind !== 'ready') return;
    const account = phase.account;
    const remaining = Date.parse(account.expires_at) - Date.now();
    const expire = () => setPhase({ kind: 'expired', account });
    if (!Number.isFinite(remaining) || remaining <= 0) {
      expire();
      return;
    }
    const handle = setTimeout(expire, Math.min(remaining, 2_147_483_647));
    return () => clearTimeout(handle);
  }, [phase]);

  if (
    merchantId !== OGABASSEY_MERCHANT_ID ||
    !UNPAID_STATUSES.has(paymentStatus)
  ) {
    return null;
  }

  const url = `/api/orders/${orderId}/piggyvest-account`;

  const poll = (startedAt: number) => {
    timer.current = setTimeout(async () => {
      if (!alive.current) return;
      try {
        const response = await fetch(url, { cache: 'no-store' });
        const body = response.ok ? await readJson(response) : null;
        const account = readAccount(body);
        if (!alive.current) return;
        if (isReceived(body)) {
          setPhase({ kind: 'received' });
          return;
        }
        if (account) {
          setPhase({ kind: 'ready', account });
          return;
        }
      } catch {
        // Transient failure: keep polling until the window closes.
      }
      if (Date.now() - startedAt >= POLL_MAX_MS) {
        setPhase({
          kind: 'error',
          message:
            'The account number is taking longer than expected. Please try again.',
        });
        return;
      }
      poll(startedAt);
    }, POLL_INTERVAL_MS);
  };

  const start = async () => {
    setPhase({ kind: 'preparing' });
    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: buildCsrfHeaders(),
      });
      const body = await readJson(response);
      if (!alive.current) return;
      if (!response.ok) {
        const error = (body as { error?: string } | null)?.error;
        setPhase({ kind: 'error', message: error || GENERIC_ERROR });
        return;
      }
      if (isReceived(body)) {
        setPhase({ kind: 'received' });
        return;
      }
      const account = readAccount(body);
      if (account) {
        setPhase({ kind: 'ready', account });
        return;
      }
      poll(Date.now());
    } catch {
      if (alive.current) setPhase({ kind: 'error', message: GENERIC_ERROR });
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>One-time account number</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        {phase.kind === 'ready' ? (
          <dl className="space-y-1 text-sm">
            <div className="flex justify-between">
              <dt>Account number</dt>
              <dd className="font-mono">{phase.account.account_number}</dd>
            </div>
            {phase.account.bank_name && (
              <div className="flex justify-between">
                <dt>Bank</dt>
                <dd>{phase.account.bank_name}</dd>
              </div>
            )}
            {phase.account.account_name && (
              <div className="flex justify-between">
                <dt>Account name</dt>
                <dd>{phase.account.account_name}</dd>
              </div>
            )}
            <div className="flex justify-between">
              <dt>Expires</dt>
              <dd>{new Date(phase.account.expires_at).toLocaleString()}</dd>
            </div>
          </dl>
        ) : phase.kind === 'preparing' ? (
          <p role="status" className="text-muted-foreground text-sm">
            Preparing account number…
          </p>
        ) : phase.kind === 'received' ? (
          <p role="status" className="text-muted-foreground text-sm">
            Payment received. This order will update shortly.
          </p>
        ) : (
          <>
            {phase.kind === 'expired' && (
              <p role="status" className="text-muted-foreground text-sm">
                Account number {phase.account.account_number} has expired and
                can no longer receive payment.
              </p>
            )}
            {phase.kind === 'error' && (
              <p role="alert" className="text-destructive text-sm">
                {phase.message}
              </p>
            )}
            <Button onClick={start}>
              {phase.kind === 'expired'
                ? 'Get a new account number'
                : 'Get one-time account number'}
            </Button>
          </>
        )}
      </CardContent>
    </Card>
  );
}
