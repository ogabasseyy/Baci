import type { OxygenProviderDiagnostic } from '@/schemas/oxygen-provider-diagnostic';
import { oxygenFailureDetails } from './failure-details';
import { redactOxygenDiagnosticText } from './redact-diagnostic';

export function oxygenDiagnostic(
  operation: OxygenProviderDiagnostic['operation'],
  kind: OxygenProviderDiagnostic['kind'],
  outcome: OxygenProviderDiagnostic['outcome'],
  startedAt: number
): OxygenProviderDiagnostic {
  return {
    operation,
    kind,
    outcome,
    httpStatus: null,
    providerCode: null,
    providerMessage: null,
    providerRequestId: null,
    capture: 'not_applicable',
    occurredAt: new Date().toISOString(),
    durationMs: Math.min(300000, Math.max(0, Date.now() - startedAt)),
  };
}
function requestValues(input: Record<string, unknown> | FormData) {
  return input instanceof FormData
    ? Object.fromEntries(
        [...input.entries()].filter(([, value]) => typeof value === 'string')
      )
    : input;
}
function oxygenHttpDiagnostic(
  response: Response,
  operation: OxygenProviderDiagnostic['operation'],
  outcome: OxygenProviderDiagnostic['outcome'],
  startedAt: number
) {
  const result = oxygenDiagnostic(operation, 'http', outcome, startedAt);
  result.httpStatus = response.status;
  const requestId =
    response.headers.get('x-request-id') ?? response.headers.get('request-id');
  // Only correlation identifiers, never arbitrary headers, signed URLs or JWTs.
  if (
    requestId &&
    /^(?:[a-f0-9]{32}|[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})$/i.test(
      requestId
    )
  )
    result.providerRequestId = requestId;
  return result;
}

export function oxygenFailureMessage(data: Record<string, unknown>) {
  if (typeof data.message === 'string') return data.message;
  return typeof data.error === 'string' ? data.error : null;
}

function captureOxygenFailureBody(
  result: OxygenProviderDiagnostic,
  body: unknown,
  input: Record<string, unknown> | FormData,
  secrets: string[],
  onDetails?: (details: string[]) => void
) {
  result.capture = 'parsed';
  if (typeof body !== 'object' || body === null || Array.isArray(body))
    return result;
  const data = body as Record<string, unknown>;
  const values = requestValues(input);
  onDetails?.(oxygenFailureDetails(data, values, secrets));
  const message = oxygenFailureMessage(data);
  if (message)
    result.providerMessage = redactOxygenDiagnosticText(
      message,
      values,
      secrets
    );
  const rawCode = data.response_code;
  const code =
    typeof rawCode === 'string' || typeof rawCode === 'number'
      ? String(rawCode)
      : '';
  if (/^[a-z0-9_-]{1,32}$/i.test(code) && !/\d{6}/.test(code))
    result.providerCode = redactOxygenDiagnosticText(
      code,
      values,
      secrets,
      false
    ).slice(0, 32);
  return result;
}

export function oxygenApprovalRejectionDiagnostic(
  response: Response,
  body: Record<string, unknown>,
  input: Record<string, unknown> | FormData,
  secrets: string[],
  startedAt: number
) {
  return captureOxygenFailureBody(
    oxygenHttpDiagnostic(response, 'approve', 'rejected', startedAt),
    body,
    input,
    secrets
  );
}

/** Bounded, allowlisted response metadata. Never retain headers or full response bodies. */
export async function readOxygenFailureDiagnostic(
  response: Response,
  operation: NonNullable<OxygenProviderDiagnostic['operation']>,
  input: Record<string, unknown> | FormData,
  secrets: string[],
  startedAt: number,
  onDetails?: (details: string[]) => void,
  onRawBytes?: (bytes: Uint8Array) => void
): Promise<OxygenProviderDiagnostic> {
  const result = oxygenHttpDiagnostic(
    response,
    operation,
    response.status >= 400 && response.status < 500 && response.status !== 408
      ? 'rejected'
      : 'indeterminate',
    startedAt
  );
  const reader = response.body?.getReader();
  if (!reader) {
    result.capture = 'unavailable';
    return result;
  }
  let size = 0;
  const chunks: Uint8Array[] = [];
  try {
    while (true) {
      const next = await reader.read();
      if (next.done) break;
      size += next.value.length;
      if (size > 16384) {
        await reader.cancel();
        result.capture = 'oversized';
        return result;
      }
      chunks.push(next.value);
    }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.length;
    }
    onRawBytes?.(bytes);
    let body: unknown;
    try {
      body = JSON.parse(new TextDecoder().decode(bytes));
    } catch {
      result.capture = 'non_json';
      return result;
    }
    return captureOxygenFailureBody(result, body, input, secrets, onDetails);
  } catch {
    result.capture = 'unavailable';
    return result;
  }
}
