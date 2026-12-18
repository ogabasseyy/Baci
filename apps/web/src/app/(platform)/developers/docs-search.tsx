'use client';

import { ArrowUpRight, Search, Sparkles, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import styles from './search.module.css';

const guides = [
  [
    'catalog',
    'Catalog and prices',
    'GET /catalog with your catalog token. Store listing_id and display price_minor as supplied. Send the saved ETag in If-None-Match and keep the snapshot on HTTP 304.',
  ],
  [
    'quotes',
    'Logistics and delivery quotes',
    'POST /quotes with a quote token, listing ID, quantity and destination. Check total_minor and expires_at before charging. A quote does not reserve stock.',
  ],
  [
    'orders',
    'Submit an order',
    'POST /orders with the order token and an Idempotency-Key. Ship on Credit requires approval and the Square capture reference. Retry with the same key and body.',
  ],
  [
    'prepaid',
    'Prepaid receipts',
    'Use GET /order-submissions with partner_order_id to check a prepaid receipt. Wait for accepted and order_id.',
  ],
  [
    'payments',
    'Invoice installments',
    'For an approved PiggyVest credit order, POST /orders/{orderId}/installments with amount_minor in kobo. Use a fresh account and key for each payment on the same invoice. Paystack uses the invoice account.',
  ],
  [
    'tracking',
    'Tracking and payment status',
    'GET /orders/{orderId} with the order credential. Read tracking, shipping_status and payment_status. The merchant chooses when to ship after a deposit.',
  ],
  [
    'checkout',
    'Cart and checkout',
    'Approved agentic checkout clients need a bearer token, HMAC signature and Api-Version. Check the merchant storefront OpenAPI for enabled routes.',
  ],
  [
    'partner-api',
    'Partnerships and access',
    'Baci issues separate catalog, quote and order credentials per merchant. A 403 can indicate a missing scope or disabled capability. Keep tokens on your server.',
  ],
  [
    'discovery',
    'Storefront discovery',
    'Use the merchant domain for /openapi.json, /.well-known/mcp.json, /.well-known/ucp and /llms.txt. Discovery depends on the merchant settings.',
  ],
  [
    'mcp',
    'AI agents and MCP',
    'Initialize POST /api/mcp with JSON-RPC. Send MCP-Protocol-Version on later requests. Public tools such as search_products and get_product are read-only.',
  ],
  [
    'rate-limits',
    'Rate limits and retries',
    'For 429 responses, wait for Retry-After. On a temporary catalog error keep the last complete snapshot.',
  ],
  [
    'versioning-and-deprecation',
    'API versions',
    'Use a supported date-based Api-Version for agentic commerce. Watch Deprecation and Sunset headers.',
  ],
  [
    'examples',
    'Request examples',
    'Choose an endpoint and copy a cURL, JavaScript or Python request. Set BACI_BASE_URL and the indicated token before running.',
  ],
] as const;

type Session = {
  prompt: (text: string) => Promise<string>;
  destroy: () => void;
};
type LocalModel = {
  availability: () => Promise<string>;
  create: () => Promise<Session>;
};

export function DocsSearch({
  mode,
  onClose,
}: {
  mode: 'ask' | 'search';
  onClose: () => void;
}) {
  const modal = useRef<HTMLDialogElement>(null);
  const session = useRef<Session | null>(null);
  const generation = useRef(0);
  const [query, setQuery] = useState('');
  const [answer, setAnswer] = useState('');
  const [attempted, setAttempted] = useState(false);
  const [busy, setBusy] = useState(false);
  const ask = mode === 'ask';
  const terms = query
    .toLowerCase()
    .split(/[^a-z0-9_-]+/)
    .filter(
      (t) =>
        t.length > 1 &&
        ![
          'can',
          'to',
          'do',
          'how',
          'what',
          'which',
          'why',
          'is',
          'the',
          'an',
          'my',
          'in',
          'for',
          'and',
          'get',
          'post',
          'with',
        ].includes(t)
    );
  const matches = guides
    .map(([id, title, text]) => ({
      id,
      title,
      text,
      score: terms.reduce(
        (n, term) =>
          n +
          (title.toLowerCase().includes(term)
            ? 4
            : text.toLowerCase().includes(term)
              ? 1
              : 0),
        0
      ),
    }))
    .filter((g) => !terms.length || g.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, ask ? 3 : 8);
  useEffect(() => {
    const el = modal.current;
    if (el?.showModal) el.showModal();
    else el?.setAttribute('open', '');
    el?.querySelector('input')?.focus();
    return () => {
      generation.current++;
      session.current?.destroy();
      session.current = null;
      el?.close?.();
    };
  }, []);
  async function respond() {
    const run = ++generation.current;
    setAttempted(true);
    setBusy(true);
    setAnswer('');
    let local: Session | undefined;
    try {
      const model = (window as Window & { LanguageModel?: LocalModel })
        .LanguageModel;
      if (
        !model ||
        (await model.availability()) !== 'available' ||
        generation.current !== run
      )
        return;
      local = await model.create();
      if (generation.current !== run) {
        local.destroy();
        return;
      }
      session.current = local;
      const reply = await local.prompt(
        [
          'Answer this Baci documentation question briefly using only the following reference. Never request credentials or claim a transaction was made. If uncertain, refer to the guides.',
          ...matches.map((g) => g.text),
          `Question: ${query}`,
        ].join('\n')
      );
      if (generation.current === run) setAnswer(reply);
    } catch {
      if (generation.current === run) setAnswer('');
    } finally {
      if (local && session.current === local) {
        session.current = null;
        local.destroy();
      }
      if (generation.current === run) setBusy(false);
    }
  }
  return (
    <dialog
      ref={modal}
      aria-label={ask ? 'Ask Docs' : 'Search documentation'}
      className={styles.dialog}
      onCancel={onClose}
    >
      <div className={styles.top}>
        {ask ? <Sparkles size={18} /> : <Search size={18} />}
        {ask ? 'Ask Docs' : 'Search documentation'}
        <button aria-label="Close search" type="button" onClick={onClose}>
          <X size={20} />
        </button>
      </div>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (!matches.length || busy) return;
          if (ask) {
            if (query.trim()) void respond();
          } else {
            window.location.hash = matches[0].id;
            onClose();
          }
        }}
      >
        <input
          type="search"
          className="ph-no-capture ph-mask"
          maxLength={300}
          autoComplete="off"
          aria-label="Search guides"
          placeholder={
            ask ? 'How do I track an order?' : 'Find an endpoint or topic…'
          }
          value={query}
          onChange={(event) => {
            generation.current++;
            session.current?.destroy();
            session.current = null;
            setBusy(false);
            setAttempted(false);
            setQuery(event.target.value);
            setAnswer('');
          }}
        />
        {ask && (
          <button
            type="submit"
            disabled={busy || !query.trim() || !matches.length}
          >
            Ask
          </button>
        )}
      </form>
      {ask && (
        <p className={styles.note}>
          Uses on-device AI when available. Otherwise, read the matched guides.
          Keep credentials out of your question.
        </p>
      )}
      <div aria-live="polite">
        {attempted && !busy && !answer && (
          <p>
            AI is unavailable on this device. Here are the closest references.
          </p>
        )}
        {busy
          ? 'Checking the guides…'
          : answer && (
              <div className={styles.answer}>
                <strong>On-device AI · Check the sources below</strong>
                <p>{answer}</p>
              </div>
            )}
      </div>
      {!matches.length && (
        <p>No matches. Try “catalog”, “checkout” or “tracking”.</p>
      )}
      {matches.map((g) => (
        <a key={g.id} href={`#${g.id}`} onClick={onClose}>
          <strong>
            {g.title} <ArrowUpRight size={14} />
          </strong>
          <span>{g.text}</span>
        </a>
      ))}
    </dialog>
  );
}
