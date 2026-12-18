'use client';
import {
  type BankRefundItem,
  bankRefundInfo,
  bankRefundItems,
  bankRefundPath,
  bankRefundStatus,
  bankRefundView,
} from '@baci/shared/schemas';
import { useEffect, useState } from 'react';
import { buildCsrfHeaders } from '@/lib/csrf';

export function BankRefunds() {
  const [items, setItems] = useState<BankRefundItem[]>([]);
  useEffect(() => {
    const controller = new AbortController();
    fetch(bankRefundPath, { cache: 'no-store', signal: controller.signal })
      .then((response) => {
        if (!response.ok) throw new Error('Refund list unavailable');
        return response.json();
      })
      .then((data) => {
        if (!controller.signal.aborted)
          setItems(bankRefundItems.parse(data).items);
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, []);
  if (!items.length) return null;
  return (
    <div className="mt-3 space-y-3">
      <p>{bankRefundInfo}</p>
      {items.map((item) => (
        <Deposit key={item.id} item={item} />
      ))}
    </div>
  );
}
function Deposit({ item }: { item: BankRefundItem }) {
  const [state, setState] = useState(item.state);
  const [account, setAccount] = useState('');
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const { body, ready, title, message, label } = bankRefundView(
    { ...item, state },
    account,
    pin
  );
  async function submit() {
    if (busy || !ready) return;
    setBusy(true);
    setAccount('');
    setPin('');
    setError('');
    try {
      const response = await fetch(bankRefundPath, {
        method: 'POST',
        headers: buildCsrfHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(body),
      });
      if (!response.ok) throw new Error();
      const next = bankRefundStatus.parse(await response.json()).state;
      if (next === 'blocked')
        setError('Check your account, PIN and available balance.');
      else setState(next);
    } catch {
      setError('Unable to confirm. Refresh Wallet to check your request.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="grid gap-2 border-t pt-3">
      <strong>{title}</strong>
      {message && <p>{message}</p>}
      {state === 'approved' && (
        <>
          <input
            className="rounded-lg border p-3"
            type="password"
            inputMode="numeric"
            maxLength={10}
            autoComplete="off"
            aria-label="Verified account number"
            placeholder="Verified account number"
            value={account}
            onChange={(e) => setAccount(e.target.value)}
          />
          <input
            className="rounded-lg border p-3"
            type="password"
            inputMode="numeric"
            maxLength={6}
            autoComplete="off"
            aria-label="Wallet PIN"
            placeholder="Wallet PIN"
            value={pin}
            onChange={(e) => setPin(e.target.value)}
          />
        </>
      )}
      {error && <p role="alert">{error}</p>}
      {label && (
        <button
          className="min-h-11 rounded-lg bg-black px-4 text-white disabled:opacity-50"
          type="button"
          disabled={busy || !ready}
          onClick={submit}
        >
          {busy ? 'Checking…' : label}
        </button>
      )}
    </div>
  );
}
