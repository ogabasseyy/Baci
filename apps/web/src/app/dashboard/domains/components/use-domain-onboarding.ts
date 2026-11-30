'use client';

import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { useToast } from '@/hooks/use-toast';
import { fetchWithCsrf } from '@/lib/api-client';
import type {
  DomainLifecycleState,
  DomainVerificationRecord,
} from '@/schemas/cloudflare-saas';
import type { DomainOnboardingState } from './dns-verification-records-alert';

function normalizeRecordsFromResponse(
  domain: string,
  result: {
    verificationRecords?: DomainVerificationRecord[];
    verification?: { type?: string; name?: string; value?: string };
  }
): DomainVerificationRecord[] {
  if (
    Array.isArray(result.verificationRecords) &&
    result.verificationRecords.length > 0
  ) {
    return result.verificationRecords;
  }
  if (result.verification?.value) {
    return [
      {
        name: result.verification.name ?? '@',
        purpose: 'routing',
        status: 'pending',
        type:
          result.verification.type === 'CNAME'
            ? 'CNAME'
            : result.verification.type === 'TXT'
              ? 'TXT'
              : 'A',
        value: result.verification.value,
      },
    ];
  }
  return [
    {
      name: domain,
      purpose: 'routing',
      status: 'pending',
      type: 'CNAME',
      value: 'customers.usebaci.com',
    },
  ];
}

export function useDomainOnboarding() {
  const router = useRouter();
  const { toast } = useToast();

  const [onboardingState, setOnboardingState] =
    useState<DomainOnboardingState | null>(null);
  const [isRefreshingRecords, setIsRefreshingRecords] = useState(false);
  const operationIdRef = useRef(0);

  const copyToClipboard = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast({
        title: 'Copied!',
        description: 'DNS record value copied to clipboard.',
      });
    } catch (error) {
      console.error('Failed to copy to clipboard:', error);
      toast({
        title: 'Failed to copy',
        description: 'Please copy the value manually.',
        variant: 'destructive',
      });
    }
  };

  const refreshVerificationRecords = async (domain: string) => {
    const opId = ++operationIdRef.current;
    setIsRefreshingRecords(true);
    try {
      const response = await fetch(
        `/api/domains/${encodeURIComponent(domain)}/verification`
      );
      if (operationIdRef.current !== opId) {
        return;
      }
      if (!response.ok) {
        toast({
          title: 'Refresh failed',
          description: 'Could not refresh DNS verification records.',
          variant: 'destructive',
        });
        return;
      }
      const data = await response.json();
      if (operationIdRef.current !== opId) {
        return;
      }
      setOnboardingState({
        domain: data.domain ?? domain,
        lifecycleState: data.lifecycleState ?? 'pending_verification',
        verificationRecords: normalizeRecordsFromResponse(domain, data),
      });
    } catch (error) {
      if (operationIdRef.current !== opId) {
        return;
      }
      console.error('Error refreshing DNS records:', error);
      toast({
        title: 'Refresh failed',
        description: 'An error occurred while refreshing DNS records.',
        variant: 'destructive',
      });
    } finally {
      if (operationIdRef.current === opId) {
        setIsRefreshingRecords(false);
      }
    }
  };

  const submitDomain = async (domain: string): Promise<boolean> => {
    operationIdRef.current += 1;
    setIsRefreshingRecords(false);
    setOnboardingState(null);

    try {
      const response = await fetchWithCsrf('/api/domains', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ domain }),
      });

      const result = await response.json();

      if (response.ok) {
        const resolvedDomain = result.domain?.domain ?? domain;
        const lifecycleState: DomainLifecycleState =
          result.lifecycleState ??
          (response.status === 202 ? 'provisioning' : 'pending_verification');

        toast({
          title:
            response.status === 202
              ? 'Domain Provisioning Started'
              : 'Domain Added!',
          description:
            response.status === 202
              ? 'DNS verification records are being prepared. Refresh shortly if TXT records are still loading.'
              : 'Your custom domain has been added. Add the DNS records below to verify.',
        });

        setOnboardingState({
          domain: resolvedDomain,
          lifecycleState,
          verificationRecords: normalizeRecordsFromResponse(
            resolvedDomain,
            result
          ),
        });

        router.refresh();
        return true;
      }

      toast({
        title: 'Failed to Add Domain',
        description: result.error || 'Could not add domain. Please try again.',
        variant: 'destructive',
      });
      return false;
    } catch (error) {
      console.error('Error adding domain:', error);
      toast({
        title: 'Error',
        description: 'An error occurred while adding the domain.',
        variant: 'destructive',
      });
      return false;
    }
  };

  return {
    copyToClipboard,
    isRefreshingRecords,
    onboardingState,
    refreshVerificationRecords,
    submitDomain,
  };
}
