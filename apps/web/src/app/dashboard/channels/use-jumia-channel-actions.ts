'use client';

import { useState } from 'react';
import type { useToast } from '@/hooks/use-toast';
import { checkProductFeedStatus, syncOrders } from './use-jumia-integrations';

type UseJumiaChannelActionsArgs = {
  refetch: () => Promise<unknown>;
  toast: ReturnType<typeof useToast>['toast'];
};

export function useJumiaChannelActions({
  refetch,
  toast,
}: UseJumiaChannelActionsArgs) {
  const [syncingIds, setSyncingIds] = useState<Set<string>>(new Set());
  const [feedCheckingIds, setFeedCheckingIds] = useState<Set<string>>(
    new Set()
  );
  const [publishIntegrationId, setPublishIntegrationId] = useState<
    string | null
  >(null);

  const handleSync = async (integrationId: string) => {
    setSyncingIds((prev) => new Set(prev).add(integrationId));
    const result = await syncOrders(integrationId);

    if (result.ok) {
      toast({ title: result.message });
      void refetch();
    } else {
      toast({
        title: 'Sync failed',
        description: result.error,
        variant: 'destructive',
      });
    }

    setSyncingIds((prev) => {
      const next = new Set(prev);
      next.delete(integrationId);
      return next;
    });
  };

  const handleCheckFeedStatus = async (integrationId: string) => {
    setFeedCheckingIds((prev) => new Set(prev).add(integrationId));
    const result = await checkProductFeedStatus(integrationId);
    if (result.ok) {
      toast({ title: result.message });
      void refetch();
    } else {
      toast({
        title: 'Feed status check failed',
        description: result.error,
        variant: 'destructive',
      });
    }
    setFeedCheckingIds((prev) => {
      const next = new Set(prev);
      next.delete(integrationId);
      return next;
    });
  };

  return {
    syncingIds,
    feedCheckingIds,
    publishIntegrationId,
    setPublishIntegrationId,
    handleSync,
    handleCheckFeedStatus,
  };
}
