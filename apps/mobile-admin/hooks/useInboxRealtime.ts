import {
  createInboxRealtimeTransport,
  type InboxRealtimeWakeupSignal,
} from '@baci/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import {
  inboxConversationsKey,
  inboxSearchPrefix,
  inboxWaitingCountKey,
} from '@/lib/inbox-query-keys';
import { fetchInboxRealtimeToken } from '@/lib/merchant-inbox-extra-api';

export type MobileInboxWakeupSignal = InboxRealtimeWakeupSignal;

/**
 * Connects to the Cloudflare Durable Object WebSocket hub for live inbox
 * wakeups. Falls back cleanly to polling when the Worker is not configured or
 * the device is offline.
 */
export function useInboxRealtime({
  merchantId,
  enabled = true,
  onWakeup,
}: {
  merchantId: string | undefined;
  enabled?: boolean;
  onWakeup?: (signal: MobileInboxWakeupSignal) => void;
}): { connected: boolean } {
  const queryClient = useQueryClient();
  const [connected, setConnected] = useState(false);
  const onWakeupRef = useRef(onWakeup);
  onWakeupRef.current = onWakeup;

  useEffect(() => {
    if (!enabled || !merchantId || typeof WebSocket === 'undefined') {
      setConnected(false);
      return;
    }

    const transport = createInboxRealtimeTransport({
      fetchTicket: fetchInboxRealtimeToken,
      onConnectionChange: setConnected,
      onWakeup: (signal) => {
        onWakeupRef.current?.(signal);
        void queryClient.invalidateQueries({
          queryKey: inboxConversationsKey(merchantId),
        });
        void queryClient.invalidateQueries({
          queryKey: inboxWaitingCountKey(merchantId),
        });
        void queryClient.invalidateQueries({
          queryKey: inboxSearchPrefix(merchantId),
        });
      },
    });

    const appStateSub = AppState.addEventListener?.('change', (nextState) => {
      if (nextState === 'active') {
        transport.reconnectNow();
      }
    });

    transport.start();
    return () => {
      appStateSub?.remove();
      transport.stop();
    };
  }, [enabled, merchantId, queryClient]);

  return { connected };
}
