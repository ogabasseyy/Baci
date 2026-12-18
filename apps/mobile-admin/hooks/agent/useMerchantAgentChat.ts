import { useChat } from '@ai-sdk/react';
import { MERCHANT_AGENT_CONTRACT_VERSION } from '@baci/shared/contracts';
import { DefaultChatTransport, type UIMessage } from 'ai';
import { fetch as expoFetch } from 'expo/fetch';
import { useEffect, useRef, useState } from 'react';
import {
  clearPersistedAgentMessages,
  loadPersistedAgentMessages,
  savePersistedAgentMessages,
} from '@/lib/agent-storage';
import { BASE_URL } from '@/lib/api-client';
import { supabase } from '@/lib/supabase';
import {
  type AttachedAgentPhoto,
  registerAgentStorageClearer,
  useAgentStore,
} from '@/stores/agent-store';
import { prepareAgentRequestBody } from './prepare-agent-request';

export interface UseMerchantAgentChatParams {
  merchantId: string;
  userId: string;
  scopeKey: string;
  branchId?: string | null;
  branchName?: string | null;
}

export function resolveOriginatingPhotoForMessage(
  messages: readonly UIMessage[],
  messageIndex: number,
  sentPhotosByDataUrl: ReadonlyMap<string, AttachedAgentPhoto>
): AttachedAgentPhoto | null {
  if (messageIndex <= 0 || messageIndex >= messages.length) return null;
  for (let i = messageIndex - 1; i >= 0; i -= 1) {
    const candidate = messages[i];
    if (!candidate) continue;
    if (candidate.role === 'assistant') return null;
    if (candidate.role === 'user') {
      const filePart = (candidate.parts ?? []).find(
        (part) =>
          part.type === 'file' &&
          'url' in part &&
          typeof part.url === 'string' &&
          sentPhotosByDataUrl.has(part.url)
      );
      if (filePart && 'url' in filePart && typeof filePart.url === 'string') {
        return sentPhotosByDataUrl.get(filePart.url) ?? null;
      }
      return null;
    }
  }
  return null;
}

/**
 * Account- and merchant-scoped chat hook mounted inside a keyed
 * `<MerchantAgentSheetSession key={scopeKey} />`.
 * - Uses `expo/fetch` for native ReadableStream SSE streaming on Hermes.
 * - Bounds outgoing payloads via `prepareAgentRequestBody` (<=1.6 MiB, latest photo only).
 * - Drops late callbacks and aborts in-flight requests if the scope changes or unmounts.
 */
export function useMerchantAgentChat({
  merchantId,
  userId,
  scopeKey,
  branchId = null,
  branchName = null,
}: UseMerchantAgentChatParams) {
  const activeScopeRef = useRef(scopeKey);
  const isSendingRef = useRef(false);
  const branchRef = useRef<{
    branchId: string | null;
    branchName: string | null;
  }>({
    branchId,
    branchName,
  });
  branchRef.current = { branchId, branchName };

  const abortControllerRef = useRef<AbortController | null>(null);
  const sentPhotosByDataUrlRef = useRef<Map<string, AttachedAgentPhoto>>(
    new Map()
  );
  const [localError, setLocalError] = useState<string | null>(null);
  const [initialMessages] = useState<UIMessage[]>(() => {
    registerAgentStorageClearer(() => clearPersistedAgentMessages());
    return loadPersistedAgentMessages(scopeKey);
  });

  const transportRef = useRef<DefaultChatTransport<UIMessage> | null>(null);
  if (!transportRef.current) {
    transportRef.current = new DefaultChatTransport<UIMessage>({
      api: `${BASE_URL}/api/merchant/agent`,
      fetch: async (input, init) => {
        const controller = new AbortController();
        abortControllerRef.current = controller;
        const upstreamSignal = init?.signal;
        if (upstreamSignal) {
          if (upstreamSignal.aborted) {
            controller.abort();
          } else {
            upstreamSignal.addEventListener('abort', () => controller.abort(), {
              once: true,
            });
          }
        }
        const response = await expoFetch(String(input), {
          method: init?.method,
          headers: init?.headers as Record<string, string> | undefined,
          body: typeof init?.body === 'string' ? init.body : undefined,
          signal: controller.signal,
        });
        return response as unknown as Response;
      },
      headers: async () => {
        const {
          data: { session },
        } = await supabase.auth.getSession();
        const headers: Record<string, string> = {
          'x-merchant-id': merchantId,
        };
        if (session?.access_token) {
          headers.Authorization = `Bearer ${session.access_token}`;
        }
        return headers;
      },
      prepareSendMessagesRequest: ({ messages }) => {
        const storedContext = useAgentStore.getState().screenContext;
        const { branchId: liveBranchId, branchName: liveBranchName } =
          branchRef.current;
        const screenContext = {
          contractVersion: MERCHANT_AGENT_CONTRACT_VERSION,
          surface: 'mobile-admin' as const,
          screen: 'home' as const,
          ...(storedContext ?? {}),
          branchId: liveBranchId,
          ...(liveBranchName ? { branchName: liveBranchName } : {}),
          timezoneOffsetMinutes: new Date().getTimezoneOffset(),
        };
        const body = prepareAgentRequestBody({ messages, screenContext });
        return { body };
      },
    });
  }

  const chat = useChat({
    id: scopeKey,
    messages: initialMessages,
    transport: transportRef.current,
    onError: (err) => {
      if (__DEV__) {
        console.warn('[MerchantAgent] stream error:', err?.message ?? err);
      }
      if (activeScopeRef.current !== scopeKey) return;
      setLocalError(
        err.message || 'Unable to reach Baci Assistant. Please try again.'
      );
    },
  });

  // Abort active stream and cancel in-flight fetch on unmount or scope change
  useEffect(() => {
    activeScopeRef.current = scopeKey;
    return () => {
      activeScopeRef.current = '';
      abortControllerRef.current?.abort();
      void chat.stop();
    };
  }, [scopeKey, chat.stop]);

  // Persist sanitized history keyed by `${merchantId}:${userId}`
  useEffect(() => {
    if (activeScopeRef.current !== scopeKey) return;
    if (chat.status === 'ready') {
      savePersistedAgentMessages(scopeKey, chat.messages);
    }
  }, [chat.messages, chat.status, scopeKey]);

  const sendPrompt = async (
    text: string,
    photo?: AttachedAgentPhoto | null
  ) => {
    const trimmed = text.trim();
    if (!trimmed && !photo) return;
    if (
      isSendingRef.current ||
      chat.status === 'submitted' ||
      chat.status === 'streaming'
    ) {
      return;
    }
    isSendingRef.current = true;
    setLocalError(null);

    try {
      if (photo) {
        sentPhotosByDataUrlRef.current.set(photo.dataUrl, photo);
        useAgentStore.getState().setAttachedPhoto(null);
      }
      const files = photo
        ? [
            {
              type: 'file' as const,
              mediaType: photo.mediaType,
              url: photo.dataUrl,
              filename: photo.fileName,
            },
          ]
        : undefined;

      await chat.sendMessage({
        text:
          trimmed ||
          'Analyze this product photo and prepare an editable product listing draft.',
        files,
      });
    } catch (err) {
      if (activeScopeRef.current !== scopeKey) return;
      setLocalError(
        err instanceof Error
          ? err.message
          : 'Could not send message. Please try again.'
      );
    } finally {
      isSendingRef.current = false;
    }
  };

  const clearConversation = () => {
    isSendingRef.current = false;
    abortControllerRef.current?.abort();
    void chat.stop();
    sentPhotosByDataUrlRef.current.clear();
    chat.setMessages([]);
    chat.clearError();
    clearPersistedAgentMessages(scopeKey);
    setLocalError(null);
  };

  const getOriginatingPhotoForMessage = (
    messageIndex: number
  ): AttachedAgentPhoto | null =>
    resolveOriginatingPhotoForMessage(
      chat.messages,
      messageIndex,
      sentPhotosByDataUrlRef.current
    );

  return {
    messages: chat.messages,
    status: chat.status,
    error: localError ?? chat.error?.message ?? null,
    isBusy: chat.status === 'submitted' || chat.status === 'streaming',
    sendPrompt,
    getOriginatingPhotoForMessage,
    stop: () => {
      abortControllerRef.current?.abort();
      void chat.stop();
    },
    clearConversation,
    merchantId,
    userId,
  };
}
