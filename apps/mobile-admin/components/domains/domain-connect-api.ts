import { Alert } from 'react-native';
import {
  API_URL,
  DomainUpgradeRequiredError,
  isUpgradeRequiredResponse,
} from '@/components/domains/domain-api-helpers';
import { supabase } from '@/lib/supabase';

const DOMAIN_CONNECT_TIMEOUT_MS = 30_000;

export interface DomainVerificationRecord {
  type: string;
  name: string;
  value: string;
}

export interface DomainVerificationInfo {
  domain: string;
  records: DomainVerificationRecord[];
}

async function readResponseJson(response: Response): Promise<unknown> {
  const contentType = response.headers.get('content-type') ?? '';
  if (!contentType.includes('application/json')) {
    return null;
  }

  return await response.json().catch(() => null);
}

async function readResponseError(
  response: Response,
  fallback: string,
  payload: unknown
): Promise<string> {
  if (
    payload &&
    typeof payload === 'object' &&
    'error' in payload &&
    typeof payload.error === 'string' &&
    payload.error.trim()
  ) {
    return payload.error;
  }

  const text = await response.text().catch(() => '');
  return text.trim() || `${fallback} (${response.status})`;
}

function isDomainVerificationRecord(
  value: unknown
): value is DomainVerificationRecord {
  if (!value || typeof value !== 'object') return false;
  const r = value as Record<string, unknown>;
  return (
    typeof r.type === 'string' &&
    typeof r.name === 'string' &&
    typeof r.value === 'string'
  );
}

function parseDomainConnectionResponse(
  value: unknown
): DomainVerificationInfo | null {
  if (!value || typeof value !== 'object') {
    return null;
  }
  const record = value as Record<string, unknown>;
  const domainObj = record.domain;
  if (
    !domainObj ||
    typeof domainObj !== 'object' ||
    typeof (domainObj as { domain?: unknown }).domain !== 'string'
  ) {
    return null;
  }
  const domainName = (domainObj as { domain: string }).domain;

  if (
    Array.isArray(record.verificationRecords) &&
    record.verificationRecords.length > 0
  ) {
    const validRecords = record.verificationRecords.filter(
      isDomainVerificationRecord
    );
    if (validRecords.length > 0) {
      return { domain: domainName, records: validRecords };
    }
  }

  const verification = record.verification;
  if (
    verification &&
    typeof verification === 'object' &&
    typeof (verification as { value?: unknown }).value === 'string'
  ) {
    const v = verification as { type?: unknown; name?: unknown; value: string };
    return {
      domain: domainName,
      records: [
        {
          type: typeof v.type === 'string' ? v.type : 'TXT',
          name: typeof v.name === 'string' ? v.name : '@',
          value: v.value,
        },
      ],
    };
  }

  return null;
}

export async function requestDomainConnection(
  cleanDomain: string
): Promise<DomainVerificationInfo> {
  const {
    data: { session },
  } = await supabase.auth.getSession();
  if (!session) throw new Error('Not authenticated');

  const controller = new AbortController();
  const timeoutId = setTimeout(
    () => controller.abort(),
    DOMAIN_CONNECT_TIMEOUT_MS
  );
  let response: Response;
  try {
    response = await fetch(`${API_URL}/domains`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${session.access_token}`,
      },
      body: JSON.stringify({ domain: cleanDomain }),
      signal: controller.signal,
    });
  } catch (error) {
    if (controller.signal.aborted) {
      throw new Error(
        'Request timed out. Check your connection and try again.',
        { cause: error }
      );
    }
    throw error;
  } finally {
    clearTimeout(timeoutId);
  }

  const result = await readResponseJson(response);

  if (!response.ok) {
    const code =
      result &&
      typeof result === 'object' &&
      'code' in result &&
      typeof (result as { code?: unknown }).code === 'string'
        ? (result as { code: string }).code
        : undefined;
    const message = await readResponseError(
      response,
      'Failed to add domain',
      result
    );
    if (isUpgradeRequiredResponse(response.status, code)) {
      throw new DomainUpgradeRequiredError(message);
    }
    throw new Error(message);
  }

  const parsed = parseDomainConnectionResponse(result);
  if (!parsed) {
    throw new Error('Unexpected server response');
  }

  return parsed;
}

export async function fetchRefreshedVerificationRecords(
  domainName: string
): Promise<DomainVerificationRecord[]> {
  const {
    data: { session },
  } = await supabase.auth.getSession();
  if (!session) throw new Error('Not authenticated');

  const controller = new AbortController();
  const timeoutId = setTimeout(
    () => controller.abort(),
    DOMAIN_CONNECT_TIMEOUT_MS
  );
  try {
    const response = await fetch(
      `${API_URL}/domains/${encodeURIComponent(domainName)}/verification`,
      {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${session.access_token}`,
        },
        signal: controller.signal,
      }
    );
    const payload = await readResponseJson(response);
    if (!response.ok) {
      throw new Error(
        await readResponseError(
          response,
          'Failed to refresh DNS records',
          payload
        )
      );
    }
    if (
      payload &&
      typeof payload === 'object' &&
      'verificationRecords' in payload &&
      Array.isArray(payload.verificationRecords)
    ) {
      const valid = payload.verificationRecords.filter(
        isDomainVerificationRecord
      );
      if (valid.length > 0) {
        return valid;
      }
    }
    throw new Error('No DNS verification records returned yet.');
  } finally {
    clearTimeout(timeoutId);
  }
}

export async function copyDomainValueToClipboard(text: string): Promise<void> {
  try {
    const clipboard = await import('expo-clipboard');
    await clipboard.setStringAsync(text);
    Alert.alert('Copied', 'Text copied to clipboard');
  } catch {
    Alert.alert('Error', 'Failed to copy to clipboard');
  }
}
