'use client';

import { Loader2, ShieldCheck } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import {
  launchMyCoverSdkFlow,
  type MyCoverSdkAction,
} from '@/lib/insurance/mycover-sdk-launch';

interface SdkClaimClientProps {
  publicKey: string | null;
  productId: string | null;
  policyId?: string | null;
  policyNumber: string | null;
  claimId?: string | null;
  email: string | null;
  phone?: string | null;
  customerName?: string | null;
  action?: MyCoverSdkAction;
}

function postWebViewEvent(payload: Record<string, unknown>) {
  if (typeof window === 'undefined') return;
  const w = window as unknown as {
    ReactNativeWebView?: { postMessage: (msg: string) => void };
  };
  w.ReactNativeWebView?.postMessage(JSON.stringify(payload));
}

export function SdkClaimClient({
  publicKey,
  productId,
  policyId,
  policyNumber,
  claimId,
  email,
  phone,
  customerName,
  action = 'claim',
}: SdkClaimClientProps) {
  const [launched, setLaunched] = useState(false);
  const didAutoLaunchRef = useRef(false);

  const launchSdk = () => {
    if (!publicKey || !productId) return;
    setLaunched(true);
    launchMyCoverSdkFlow({
      action,
      publicKey,
      productId,
      policyId,
      policyNumber,
      claimId,
      email,
      phone,
      customerName,
      callback: () => {
        postWebViewEvent({ type: 'claim_completed', policyNumber });
      },
    });
  };

  useEffect(() => {
    if (
      typeof window !== 'undefined' &&
      new URLSearchParams(window.location.search).has('token')
    ) {
      window.history.replaceState(null, '', window.location.pathname);
    }
  }, []);

  useEffect(() => {
    if (!publicKey || !productId || didAutoLaunchRef.current) return;
    didAutoLaunchRef.current = true;
    setLaunched(true);
    launchMyCoverSdkFlow({
      action,
      publicKey,
      productId,
      policyId,
      policyNumber,
      claimId,
      email,
      phone,
      customerName,
      callback: () => {
        postWebViewEvent({ type: 'claim_completed', policyNumber });
      },
    });
  }, [
    action,
    publicKey,
    productId,
    policyId,
    policyNumber,
    claimId,
    email,
    phone,
    customerName,
  ]);

  if (!publicKey || !productId) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center p-6 text-center space-y-3 bg-background">
        <ShieldCheck className="size-10 text-muted-foreground" />
        <h1 className="text-lg font-semibold">Claim Window Unavailable</h1>
        <p className="text-sm text-muted-foreground max-w-sm">
          Missing Ogabassey Assurance claim configuration. Please contact
          support.
        </p>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex flex-col items-center justify-center p-6 text-center space-y-4 bg-background">
      <ShieldCheck className="size-10 text-emerald-600" />
      <h1 className="text-lg font-semibold">Ogabassey Assurance Claim</h1>
      <p className="text-sm text-muted-foreground max-w-sm">
        {launched
          ? 'Ogabassey Assurance claim portal is loading…'
          : 'Tap below to open your Ogabassey Assurance claim form.'}
      </p>
      {launched ? (
        <Loader2 className="size-5 animate-spin text-muted-foreground" />
      ) : null}
      <div className="flex gap-3">
        <Button onClick={launchSdk}>Reopen Claim Form</Button>
        <Button
          variant="outline"
          onClick={() => postWebViewEvent({ type: 'close' })}
        >
          Close
        </Button>
      </div>
    </div>
  );
}
