import * as Crypto from 'expo-crypto';
import { useRef, useState } from 'react';
import {
  loadOrCreateAgentDraftState,
  saveAgentDraftState,
} from '@/lib/agent-draft-storage';
import { apiClient } from '@/lib/api-client';

export type AgentDraftPhase = 'editing' | 'submitting' | 'created' | 'error';

function isDefinitiveClientRejection(err: unknown): boolean {
  if (!(err instanceof Error) || !('statusCode' in err)) {
    return false;
  }
  const statusCode = (err as { statusCode?: unknown }).statusCode;
  if (typeof statusCode !== 'number') {
    return false;
  }
  if (statusCode === 409) {
    const data = (err as { data?: unknown }).data;
    const code =
      data && typeof data === 'object'
        ? (data as { code?: unknown }).code
        : undefined;
    // Confirmed database uniqueness rejection (e.g. duplicate slug/SKU) never created a row;
    // unfreeze so the merchant can edit and retry with a fresh idempotency key.
    return code === '23505';
  }
  // Auth/permission rejections (401/403) on a retry cannot prove an earlier
  // ambiguous submission failed; preserve the frozen payload and key for recovery.
  return statusCode === 400 || statusCode === 422;
}

interface UsePersistedAgentDraftOptions<TResult> {
  merchantId: string;
  draftKey: string;
  endpoint: string;
  onSuccess?: (result: TResult) => void;
}

function parseFrozenPayload(
  raw: string | undefined
): Record<string, unknown> | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === 'object'
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

export function usePersistedAgentDraft<TResult>({
  merchantId,
  draftKey,
  endpoint,
  onSuccess,
}: UsePersistedAgentDraftOptions<TResult>) {
  const initialDraft = useRef(
    loadOrCreateAgentDraftState<TResult>(merchantId, draftKey, () =>
      Crypto.randomUUID()
    )
  );
  const idempotencyKeyRef = useRef<string>(initialDraft.current.idempotencyKey);
  const submittedPayloadRef = useRef<string | undefined>(
    initialDraft.current.submittedPayload
  );

  const [phase, setPhase] = useState<AgentDraftPhase>(
    initialDraft.current.result ? 'created' : 'editing'
  );
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [result, setResult] = useState<TResult | null>(
    initialDraft.current.result ?? null
  );
  const [hasFrozenSubmission, setHasFrozenSubmission] = useState<boolean>(
    Boolean(initialDraft.current.submittedPayload)
  );
  const frozenPayload = parseFrozenPayload(
    initialDraft.current.submittedPayload
  );

  const submit = async (
    buildPayload: (
      idempotencyKey: string
    ) => Promise<Record<string, unknown>> | Record<string, unknown>,
    fallbackError: string
  ): Promise<void> => {
    if (phase === 'submitting' || phase === 'created') return;
    setPhase('submitting');
    setErrorMsg(null);

    try {
      const payloadBody =
        submittedPayloadRef.current ??
        JSON.stringify(await buildPayload(idempotencyKeyRef.current));
      submittedPayloadRef.current = payloadBody;
      setHasFrozenSubmission(true);
      saveAgentDraftState<TResult>(merchantId, draftKey, {
        idempotencyKey: idempotencyKeyRef.current,
        submittedPayload: payloadBody,
      });

      const response = await apiClient<TResult>(endpoint, {
        method: 'POST',
        headers: { 'x-merchant-id': merchantId },
        body: payloadBody,
      });

      saveAgentDraftState<TResult>(merchantId, draftKey, {
        idempotencyKey: idempotencyKeyRef.current,
        submittedPayload: payloadBody,
        result: response,
      });
      setResult(response);
      setPhase('created');
      onSuccess?.(response);
    } catch (err) {
      if (isDefinitiveClientRejection(err)) {
        submittedPayloadRef.current = undefined;
        setHasFrozenSubmission(false);
        idempotencyKeyRef.current = Crypto.randomUUID();
        saveAgentDraftState<TResult>(merchantId, draftKey, {
          idempotencyKey: idempotencyKeyRef.current,
        });
      }
      setPhase('error');
      setErrorMsg(err instanceof Error ? err.message : fallbackError);
    }
  };

  return {
    idempotencyKey: idempotencyKeyRef.current,
    phase,
    errorMsg,
    setErrorMsg,
    result,
    hasFrozenSubmission,
    frozenPayload,
    submit,
  };
}
