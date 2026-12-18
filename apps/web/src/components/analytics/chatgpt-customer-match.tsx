'use client';
import { useLayoutEffect, useRef, useSyncExternalStore } from 'react';
import { useCustomerAuth } from '@/contexts/customer-auth-context';
import { subscribeCustomerIdentityInvalidation } from '@/contexts/customer-identity-invalidation';
import {
  getLiveCustomerIdentity,
  subscribeCustomerIdentityChange,
} from '@/contexts/customer-live-identity';
import { isAnalyticsAllowed } from '@/lib/analytics-consent';
import { observeChatgptOwner } from '@/lib/chatgpt-ads/funnel';
import {
  clearChatgptIdentity,
  measurementQueue,
} from '@/lib/chatgpt-ads/pixel-client';
import { isMarketingAllowed } from '@/lib/marketing-consent';
import { useConsentSnapshot } from './use-consent-snapshot';

function permitted() {
  return isAnalyticsAllowed() && isMarketingAllowed();
}
async function digest(value: string) {
  const bytes = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(value)
  );
  return Array.from(new Uint8Array(bytes), (byte) =>
    byte.toString(16).padStart(2, '0')
  ).join('');
}

function update(pixelId: string, user: Record<string, string>) {
  try {
    measurementQueue(pixelId)?.('init', { pixelId, user });
  } catch {
    /* SDK failures must not affect sign-in. */
  }
}

// Read only the authenticated storefront session. Never store contact fields
// in browser storage or reuse an identity across pixel owners.
export function ChatgptCustomerMatch({
  merchantId,
  merchantSlug,
}: {
  merchantId: string;
  merchantSlug: string;
}) {
  const { customer, user, isLoading, isAuthenticated } = useCustomerAuth();
  const allowed = useConsentSnapshot(permitted);
  const identity = useSyncExternalStore(
    subscribeCustomerIdentityChange,
    getLiveCustomerIdentity,
    () => null
  );
  const retired = useRef<typeof identity>(null);
  useLayoutEffect(() => {
    if (
      !allowed ||
      isLoading ||
      !isAuthenticated ||
      !customer?.id ||
      !user?.id ||
      !merchantId
    )
      return;
    const live = getLiveCustomerIdentity();
    if (
      identity !== live ||
      retired.current === live ||
      live.merchantSlug !== merchantSlug ||
      live.customerId !== customer.id ||
      live.userId !== user.id
    )
      return;
    let active = true;
    let generation = 0;
    let applied: string | undefined;
    function clear() {
      generation++;
      if (applied) clearChatgptIdentity(applied);
      applied = undefined;
    }
    function invalidate() {
      active = false;
      clear();
    }
    function retire() {
      retired.current = live;
      invalidate();
    }
    const removeIdentity = subscribeCustomerIdentityChange(retire);
    const crossTab = subscribeCustomerIdentityInvalidation((source) => {
      if (source === 'notice') retire();
    });
    const removeOwner = observeChatgptOwner((owner) => {
      clear();
      if (
        !active ||
        !crossTab.available ||
        owner?.merchantId !== merchantId ||
        !permitted()
      )
        return;
      const version = generation;
      const email = user.email?.trim().toLowerCase();
      void Promise.all([
        digest(customer.id.trim()),
        email ? digest(email) : undefined,
      ])
        .then(([external, emailHash]) => {
          if (
            !active ||
            version !== generation ||
            getLiveCustomerIdentity() !== live ||
            !permitted()
          )
            return;
          applied = owner.pixelId;
          update(owner.pixelId, {
            external_id_sha256: external,
            ...(emailHash ? { email_sha256: emailHash } : {}),
          });
        })
        .catch(() => {
          /* Web Crypto may be unavailable. */
        });
    });
    return () => {
      invalidate();
      removeOwner();
      removeIdentity();
      crossTab.unsubscribe();
    };
  }, [
    identity,
    allowed,
    customer,
    user,
    isAuthenticated,
    isLoading,
    merchantId,
    merchantSlug,
  ]);
  return null;
}
