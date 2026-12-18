'use client';
import { ArrowLeft, Smartphone } from 'lucide-react';
import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { OxygenExternalSelfieWait } from './OxygenExternalSelfieWait';
import { OxygenPhoneHandoff } from './OxygenPhoneHandoff';
import { OxygenSelfieLoading } from './OxygenSelfieLoading';
import { OxygenSelfieSessionRecovery } from './OxygenSelfieSessionRecovery';
import { selfieLinkExpired } from './selfie-link-expired';
import { useOxygenHostedSelfieRenewal } from './use-oxygen-hosted-selfie-renewal';
import { useOxygenSelfieStatus } from './use-oxygen-selfie-status';

const SELFIE_FRAME_WAIT_MS = 12_000;

export function isOxygenSelfieUrl(
  url: string,
  origins: readonly string[] = []
): boolean {
  try {
    const parsed = new URL(url);
    return (
      parsed.protocol === 'https:' &&
      !parsed.port &&
      origins.includes(parsed.origin) &&
      !parsed.username &&
      !parsed.password
    );
  } catch {
    return false;
  }
}
export function OxygenHostedSelfie({
  url,
  selfieOrigins = [],
  onClose,
  workflowId,
  phoneHandoffAvailable = false,
  onRenew,
  onConfirmed = () => {
    /* Optional outside checkout. */
  },
}: {
  url: string;
  selfieOrigins?: readonly string[];
  onClose(): void;
  workflowId?: string;
  phoneHandoffAvailable?: boolean;
  onConfirmed?(): void;
  onRenew?(
    automatic: boolean,
    signal: AbortSignal
  ): Promise<'confirmed' | 'renewed'>;
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  const lastHint = useRef(0);
  const [phone, setPhone] = useState(false);
  const [external, setExternal] = useState(false);
  const [expiredAtClick, setExpiredAtClick] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [slowUrl, setSlowUrl] = useState<string>();
  const [confirming, setConfirming] = useState(false);
  useEffect(() => {
    void url; // A different link starts a new capture/loading session.
    setLoaded(false);
    setSlowUrl(undefined);
    setConfirming(false);
    setExternal(false);
    setExpiredAtClick(false);
  }, [url]);
  const trustedOrigin = isOxygenSelfieUrl(url, selfieOrigins)
    ? new URL(url).origin
    : null;
  const renewal = useOxygenHostedSelfieRenewal(
    url,
    Boolean(trustedOrigin) && !phone && !external,
    onRenew,
    onConfirmed
  );
  const status = useOxygenSelfieStatus(
    trustedOrigin && !renewal.renewing ? workflowId : undefined,
    onConfirmed
  );
  const retryFromHint = useEffectEvent(() => status.retry());
  useEffect(() => {
    if (!external || !workflowId) return;
    function onVisibilityChange() {
      if (document.visibilityState === 'visible') retryFromHint();
    }
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () =>
      document.removeEventListener('visibilitychange', onVisibilityChange);
  }, [external, workflowId]);
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (
        !trustedOrigin ||
        !workflowId ||
        event.origin !== trustedOrigin ||
        event.source !== frame.current?.contentWindow ||
        event.data !== 'FACE_RECOGNITION_SUCCESS' ||
        Date.now() - lastHint.current < 10_000
      )
        return;
      lastHint.current = Date.now();
      setConfirming(true);
      retryFromHint(); // Hint only; KYC must confirm DONE.
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [trustedOrigin, workflowId]);
  const canOpenExternal = Boolean(
    trustedOrigin &&
      !phone &&
      !external &&
      !expiredAtClick &&
      !renewal.expired &&
      !renewal.renewing
  );
  useEffect(() => {
    if (!canOpenExternal || loaded) return;
    const timer = window.setTimeout(
      () => setSlowUrl(url),
      SELFIE_FRAME_WAIT_MS
    );
    return () => window.clearTimeout(timer);
  }, [canOpenExternal, loaded, url]);
  const slow = !loaded && slowUrl === url;
  const showConfirming = confirming && !status.paused;
  return (
    <section
      className="flex h-full min-h-0 flex-col bg-white"
      aria-label="Selfie verification"
    >
      <header className="flex shrink-0 items-center gap-2 border-b border-gray-100 px-3 py-2">
        <button
          type="button"
          aria-label="Back to application"
          onClick={onClose}
          className="flex size-11 items-center justify-center rounded-full hover:bg-gray-100"
        >
          <ArrowLeft aria-hidden="true" className="size-5" />
        </button>
        <h2 className="font-semibold">Verify it’s you</h2>
      </header>
      {phone && workflowId && phoneHandoffAvailable ? (
        <OxygenPhoneHandoff
          workflowId={workflowId}
          onPrepared={status.retry}
          onBack={() => setPhone(false)}
        />
      ) : external ? (
        <OxygenExternalSelfieWait
          onCheck={workflowId ? status.retry : undefined}
          onBack={() => setExternal(false)}
        />
      ) : trustedOrigin &&
        (expiredAtClick || renewal.expired || renewal.renewing) ? (
        <OxygenSelfieSessionRecovery
          renewing={renewal.renewing}
          error={renewal.error}
          onRetry={onRenew ? renewal.retry : undefined}
        />
      ) : trustedOrigin ? (
        <div className="relative min-h-0 flex-1 bg-white">
          {(!loaded || showConfirming) && (
            <OxygenSelfieLoading confirming={showConfirming} slow={slow} />
          )}
          <iframe
            ref={frame}
            key={url}
            title="Oxygen selfie verification"
            src={url}
            allow="camera"
            aria-busy={!loaded}
            referrerPolicy="no-referrer"
            onLoad={() => setLoaded(true)}
            className={`h-full w-full border-0 bg-white ${!loaded || showConfirming ? 'invisible' : ''}`}
          />
        </div>
      ) : (
        <p role="alert" className="p-6">
          This verification link cannot be opened here.
        </p>
      )}
      {!phone && ((workflowId && phoneHandoffAvailable) || canOpenExternal) && (
        <footer className="shrink-0 border-t border-gray-100 bg-white p-3">
          {canOpenExternal && (
            <a
              href={url}
              data-ph-block
              target="_blank"
              rel="noopener noreferrer"
              onClick={(event) => {
                if (selfieLinkExpired(url)) {
                  event.preventDefault();
                  setExpiredAtClick(true);
                  renewal.retry();
                  return;
                }
                setExternal(true);
                setConfirming(false);
                if (workflowId) status.retry();
              }}
              className="mb-3 flex min-h-11 items-center justify-center rounded-xl border border-gray-300 px-4 py-2 text-sm font-semibold text-gray-900"
            >
              Open camera in a new tab
            </a>
          )}
          {workflowId && phoneHandoffAvailable && (
            <>
              <button
                type="button"
                onClick={() => {
                  setPhone(true);
                  setConfirming(false);
                  status.retry();
                }}
                className="flex min-h-14 w-full items-center justify-center gap-3 rounded-xl bg-store-primary px-4 py-3 text-sm font-semibold text-store-primary-text"
              >
                <Smartphone className="size-5" aria-hidden="true" />
                Continue on your phone
              </button>
              <p className="mt-2 text-center text-xs text-gray-500">
                Scan a QR code to use your phone’s camera.
              </p>
            </>
          )}
        </footer>
      )}
      {status.paused && (
        <div role="status" className="p-3 text-sm text-gray-600">
          Oxygen hasn’t confirmed your selfie yet.{' '}
          <button
            type="button"
            className="underline"
            onClick={() => {
              setConfirming(false);
              status.retry();
            }}
          >
            Check again
          </button>
        </div>
      )}
    </section>
  );
}
