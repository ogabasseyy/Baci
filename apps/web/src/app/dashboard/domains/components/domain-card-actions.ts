'use client';

import type { useRouter } from 'next/navigation';
import type { useToast } from '@/hooks/use-toast';
import { fetchWithCsrf } from '@/lib/api-client';
import type { DomainVerificationRecord } from '@/schemas/cloudflare-saas';
import { setPrimaryDomain } from '../actions';

const DOMAIN_VERIFY_TIMEOUT_MS = 35_000;

type ToastFn = ReturnType<typeof useToast>['toast'];
type AppRouter = ReturnType<typeof useRouter>;

export interface DomainActionContext {
  domainName: string;
  toast: ToastFn;
  router: AppRouter;
}

export async function runVerifyDomain({
  domainName,
  toast,
  router,
  setIsVerifying,
  setPendingRecords,
}: DomainActionContext & {
  setIsVerifying: (verifying: boolean) => void;
  setPendingRecords: (records: DomainVerificationRecord[]) => void;
}): Promise<void> {
  const controller = new AbortController();
  const timeoutId = setTimeout(
    () => controller.abort(),
    DOMAIN_VERIFY_TIMEOUT_MS
  );

  try {
    const response = await fetchWithCsrf(
      `/api/domains/${encodeURIComponent(domainName)}/verify`,
      {
        method: 'POST',
        signal: controller.signal,
      }
    );
    clearTimeout(timeoutId);
    const data = await response.json();

    if (response.ok && data.success) {
      setPendingRecords([]);
      toast({
        title: 'Domain Verified! ✅',
        description: `${domainName} has been verified and is now active.`,
      });
      router.refresh();
    } else {
      if (Array.isArray(data.verificationRecords)) {
        setPendingRecords(data.verificationRecords);
      }
      toast({
        title: 'Verification Failed',
        description:
          data.error ||
          'Could not verify domain. Please check your DNS records.',
        variant: 'destructive',
      });
    }
  } catch (error) {
    clearTimeout(timeoutId);
    console.error('Error verifying domain', error);
    toast({
      title: 'Verification Error',
      description:
        error instanceof Error && error.name === 'AbortError'
          ? 'Request timed out. Please try again.'
          : 'An error occurred while verifying the domain. Please try again.',
      variant: 'destructive',
    });
  } finally {
    setIsVerifying(false);
  }
}

export async function runDeleteDomain({
  domainName,
  toast,
  router,
  setIsDeleting,
  setShowDeleteDialog,
}: DomainActionContext & {
  setIsDeleting: (deleting: boolean) => void;
  setShowDeleteDialog: (open: boolean) => void;
}): Promise<void> {
  const controller = new AbortController();
  const timeoutId = setTimeout(
    () => controller.abort(),
    DOMAIN_VERIFY_TIMEOUT_MS
  );

  try {
    const response = await fetchWithCsrf(
      `/api/domains/${encodeURIComponent(domainName)}`,
      {
        method: 'DELETE',
        signal: controller.signal,
      }
    );
    clearTimeout(timeoutId);

    if (response.ok) {
      const data = (await response.json().catch(() => null)) as {
        released?: boolean;
      } | null;
      if (response.status === 202 || data?.released === false) {
        toast({
          title: 'Deletion In Progress',
          description:
            'Provider cleanup is finishing in the background. This domain will disappear once removal completes.',
        });
      } else {
        toast({
          title: 'Domain Deleted',
          description: 'The domain has been successfully removed.',
        });
      }
      setShowDeleteDialog(false);
      router.refresh();
    } else {
      const data = await response.json();
      toast({
        title: 'Error',
        description: data.error || 'Failed to delete domain',
        variant: 'destructive',
      });
    }
  } catch (error) {
    clearTimeout(timeoutId);
    console.error('Error deleting domain', error);
    toast({
      title: 'Error',
      description:
        error instanceof Error && error.name === 'AbortError'
          ? 'Request timed out. Please try again.'
          : 'An error occurred while deleting the domain',
      variant: 'destructive',
    });
  } finally {
    setIsDeleting(false);
  }
}

export async function runSetPrimaryDomain({
  domainName,
  toast,
  router,
  setIsSettingPrimary,
}: DomainActionContext & {
  setIsSettingPrimary: (saving: boolean) => void;
}): Promise<void> {
  try {
    const result = await setPrimaryDomain(domainName);
    if (!result.success) {
      throw new Error(result.error);
    }
    toast({
      title: 'Success',
      description: 'Domain set as primary',
    });
    router.refresh();
  } catch (error) {
    toast({
      title: 'Error',
      description:
        error instanceof Error ? error.message : 'Failed to set primary domain',
      variant: 'destructive',
    });
  } finally {
    setIsSettingPrimary(false);
  }
}
