'use client';
import {
  type CommissionAction,
  type CommissionQueue,
  type CommissionRow,
  commissionPath,
  commissionText,
  loadCommissions,
} from '@baci/shared/schemas';
import { useState } from 'react';
import { buildCsrfHeaders } from '@/lib/csrf';

async function call(body?: object) {
  const res = await fetch(commissionPath, {
    cache: 'no-store',
    ...(body
      ? {
          method: 'POST',
          headers: buildCsrfHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify(body),
        }
      : {}),
  });
  if (!res.ok) throw new Error('Payout unavailable');
  return res.json();
}
export function CommissionPayouts() {
  const [queue, setQueue] = useState<CommissionQueue | null>(null);
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  const [confirm, setConfirm] = useState<{
    id: string;
    action: CommissionAction;
  } | null>(null);
  async function run(decision?: {
    item: CommissionRow;
    action: CommissionAction;
  }) {
    if (busy) return;
    setBusy(true);
    setConfirm(null);
    setNotice('');
    const result = await loadCommissions(call, decision);
    setQueue(result.queue);
    setNotice(result.notice);
    setBusy(false);
  }
  const btn =
    'rounded-lg border px-4 py-2 text-sm font-medium disabled:opacity-50';
  return (
    <section className="mb-5 rounded-xl border bg-card p-4">
      <div className="flex items-center justify-between">
        <button
          type="button"
          className="font-semibold"
          aria-expanded={open}
          disabled={busy}
          onClick={() => {
            setOpen(!open);
            if (!open) void run();
          }}
        >
          Commission payouts
        </button>
        <button
          type="button"
          className={btn}
          disabled={busy}
          onClick={() => {
            setOpen(true);
            void run();
          }}
        >
          {busy ? 'Checking…' : open ? 'Refresh' : 'View requests'}
        </button>
      </div>
      {open && (
        <>
          <p role="status" className="mt-2 text-sm">
            {notice}
          </p>
          {queue && !queue.enabled && (
            <p>Business wallet payments are disabled.</p>
          )}
          {queue?.items.length === 0 && <p>No payout requests yet.</p>}
          {queue?.items.map((item) => {
            const t = commissionText(item);
            return (
              <article
                key={item.id}
                className="mt-3 grid gap-2 border-t pt-4 text-sm"
              >
                <div className="flex flex-wrap justify-between gap-2">
                  <strong>{t.title}</strong>
                  <span className="capitalize">{item.state}</span>
                </div>
                <p>
                  {t.date} · {t.destination}
                </p>
                <p className="text-muted-foreground">{t.orders}</p>
                {t.reference && <p className="break-all">{t.reference}</p>}
                {confirm?.id === item.id ? (
                  <div className="space-y-2">
                    <p>
                      {confirm.action === 'approve'
                        ? 'Send this amount from the PiggyVest business wallet to the verified account above?'
                        : 'Reject this request and release eligible commissions?'}
                    </p>
                    <button
                      type="button"
                      className={btn}
                      onClick={() => setConfirm(null)}
                    >
                      Cancel
                    </button>{' '}
                    <button
                      type="button"
                      className={btn}
                      disabled={busy}
                      onClick={() => run({ item, action: confirm.action })}
                    >
                      {confirm.action === 'approve'
                        ? 'Confirm payment'
                        : 'Confirm rejection'}
                    </button>
                  </div>
                ) : (
                  <div className="flex gap-2">
                    {item.state === 'requested' &&
                      item.tail &&
                      queue.enabled && (
                        <button
                          type="button"
                          className={`${btn} bg-primary text-primary-foreground`}
                          disabled={busy}
                          onClick={() =>
                            setConfirm({ id: item.id, action: 'approve' })
                          }
                        >
                          Approve &amp; Pay
                        </button>
                      )}
                    {['requested', 'held'].includes(item.state) && (
                      <button
                        type="button"
                        className={btn}
                        disabled={busy}
                        onClick={() =>
                          setConfirm({ id: item.id, action: 'reject' })
                        }
                      >
                        Reject
                      </button>
                    )}
                    {item.state === 'processing' && (
                      <button
                        type="button"
                        className={btn}
                        disabled={busy}
                        onClick={() => run({ item, action: 'check' })}
                      >
                        Check status
                      </button>
                    )}
                  </div>
                )}
              </article>
            );
          })}
        </>
      )}
    </section>
  );
}
