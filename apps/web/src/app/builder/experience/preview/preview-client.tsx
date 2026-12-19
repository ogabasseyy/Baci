'use client';
import { type ReactNode, useState } from 'react';
import { ConnectionCard } from '@/components/storefront/experience/ConnectionCard';
import {
  ExperienceFrame,
  type ExperienceFrameLaunch,
} from '@/components/storefront/experience/ExperienceFrame';
import { apiPost } from '@/lib/api-client';
import { BUILDER_PREVIEW_SESSION_URL } from '@/lib/builder-connector/resource';

const retryMessage =
  'Preview temporarily unavailable. Try again in 30 seconds.';
const localPath = '/api/builder-experience/preview';
const sharedRequest = {
  credentials: 'include',
  cache: 'no-store',
  redirect: 'error',
} as const;
async function openWithBaci(input: {
  merchantId: string;
  buildId: string;
  routeId?: string;
}): Promise<Launch> {
  const probe = await fetch(
    `${BUILDER_PREVIEW_SESSION_URL}?${new URLSearchParams(input)}`,
    { ...sharedRequest, signal: AbortSignal.timeout(15000) }
  );
  if (probe.status >= 500 || probe.status === 429) throw Error('RETRY_PREVIEW');
  if (!probe.ok) throw Error('PREVIEW_UNAVAILABLE');
  const { csrf } = await probe.json();
  if (typeof csrf !== 'string' || !csrf) throw Error('PREVIEW_UNAVAILABLE');
  const response = await fetch(BUILDER_PREVIEW_SESSION_URL, {
    ...sharedRequest,
    signal: AbortSignal.timeout(90000),
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-preview-csrf': csrf },
    body: JSON.stringify(input),
  });
  if (response.status >= 500 || response.status === 429)
    throw Error('RETRY_PREVIEW');
  if (!response.ok) throw Error('PREVIEW_UNAVAILABLE');
  return response.json();
}
type Launch = ExperienceFrameLaunch & { bindingId: string; merchantId: string };
export function PreviewClient({
  merchantId,
  buildId,
  routeId,
  ownerLogin,
  signInFallback,
}: {
  merchantId: string;
  buildId: string;
  routeId?: string;
  ownerLogin?: ReactNode;
  signInFallback?: string;
}) {
  const [session, setSession] = useState<{
    launch: Launch;
    isActive: () => Promise<boolean>;
  } | null>(null);
  const [error, setError] = useState('');
  const [switchOwner, setSwitchOwner] = useState(false);
  const [busy, setBusy] = useState(false);
  async function launch() {
    setBusy(true);
    setError('');
    try {
      const input = {
        merchantId,
        buildId,
        ...(routeId ? { routeId } : {}),
      };
      const launch = signInFallback
        ? await openWithBaci(input)
        : await apiPost<Launch>(localPath, input);
      setSession({
        launch,
        isActive: async () => {
          try {
            const r = await fetch(
              `${signInFallback ? BUILDER_PREVIEW_SESSION_URL : localPath}?bindingId=${encodeURIComponent(launch.bindingId)}&merchantId=${encodeURIComponent(merchantId)}`,
              signInFallback ? sharedRequest : { cache: 'no-store' }
            );
            if (!r.ok) return false;
            const body: unknown = await r.json();
            return (
              typeof body === 'object' &&
              body !== null &&
              'active' in body &&
              body.active === true
            );
          } catch {
            return false;
          }
        },
      });
    } catch (reason) {
      if (signInFallback) setSession(null);
      setError(
        (reason instanceof Error && reason.message === 'RETRY_PREVIEW') ||
          (signInFallback &&
            (reason instanceof TypeError ||
              (reason instanceof DOMException &&
                ['AbortError', 'TimeoutError'].includes(reason.name))))
          ? retryMessage
          : 'Preview unavailable. Sign in or request a fresh build.'
      );
    } finally {
      setBusy(false);
    }
  }
  const notice = 'Demo mode · No real orders or payments';
  if (switchOwner && ownerLogin) return <>{ownerLogin}</>;
  if (!session) {
    return (
      <ConnectionCard>
        <h1>Preview your store</h1>
        <p>{notice}</p>
        <button
          className="primary"
          type="button"
          disabled={busy}
          onClick={launch}
        >
          {busy ? 'Opening preview…' : 'Open private preview'}
        </button>
        {error ? <p role="alert">{error}</p> : null}
        {error && ownerLogin ? (
          <button
            type="button"
            disabled={busy}
            onClick={() => setSwitchOwner(true)}
          >
            Use another Baci account
          </button>
        ) : null}
        {error && error !== retryMessage && signInFallback ? (
          <a href={signInFallback}>Sign in to Baci</a>
        ) : null}
      </ConnectionCard>
    );
  }
  return (
    <main>
      <header className="flex flex-wrap items-center justify-between gap-2 bg-[#271e58] px-4 py-2 text-white">
        <div>
          <h1 className="text-base font-semibold">Baci · Private preview</h1>
          <p className="text-xs text-violet-100">{notice}</p>
        </div>
        <button
          type="button"
          disabled={busy}
          onClick={launch}
          className="min-h-11 rounded-xl bg-white/10 px-3 text-sm font-semibold hover:bg-white/20"
        >
          {busy ? 'Opening preview…' : 'Reopen preview'}
        </button>
      </header>
      {error ? <p role="alert">{error}</p> : null}
      <ExperienceFrame launch={session.launch} isActive={session.isActive} />
    </main>
  );
}
