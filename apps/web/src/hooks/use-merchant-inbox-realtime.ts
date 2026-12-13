'use client';

import {
  createInboxRealtimeTransport,
  type InboxRealtimeWakeupSignal,
} from '@baci/shared';
import { useEffect, useRef, useState } from 'react';
import { fetchMerchantInboxRealtimeToken } from '@/lib/merchant-inbox-realtime-api';

export type InboxWakeupSignal = InboxRealtimeWakeupSignal;

/**
 * Subscribes to the Cloudflare Durable Object wakeup hub when configured.
 * Falls back silently to polling (`connected: false`) when disabled or offline.
 */
export function useMerchantInboxRealtime(
  enabled: boolean,
  onWakeup: (signal: InboxWakeupSignal) => void
): { connected: boolean } {
  const [connected, setConnected] = useState(false);
  const onWakeupRef = useRef(onWakeup);
  onWakeupRef.current = onWakeup;

  useEffect(() => {
    if (!enabled || typeof WebSocket === 'undefined') {
      setConnected(false);
      return;
    }

    const transport = createInboxRealtimeTransport({
      fetchTicket: fetchMerchantInboxRealtimeToken,
      onConnectionChange: setConnected,
      onWakeup: (signal) => onWakeupRef.current(signal),
    });

    transport.start();
    return () => {
      transport.stop();
    };
  }, [enabled]);

  return { connected };
}
