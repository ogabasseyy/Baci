import 'server-only';

import type { AwsSesConfig } from '@/lib/aws-ses/config';
import { signAwsRequest } from './sigv4';

export type SesFetchImplementation = (
  input: string | URL | Request,
  init?: RequestInit
) => Promise<Response>;

export class AwsSesError extends Error {
  readonly statusCode?: number;
  readonly code?: string;

  constructor(
    message: string,
    options?: { statusCode?: number; code?: string }
  ) {
    super(message);
    this.name = 'AwsSesError';
    this.statusCode = options?.statusCode;
    this.code = options?.code;
  }
}

export interface SesDomainIdentityResult {
  domain: string;
  verified: boolean;
  dkimTokens: string[];
}

export interface SendSesEmailInput {
  config: AwsSesConfig;
  fromAddress: string;
  fromName?: string;
  replyTo?: string;
  to: string;
  toName?: string;
  subject: string;
  html: string;
  text: string;
  tenantName?: string;
  configurationSetName?: string;
  listUnsubscribeUrl?: string;
  tags?: Record<string, string>;
  fetchImpl?: SesFetchImplementation;
}

const CONTROL_CHARS_REGEX = /[\r\n\0]+/g;
const TAG_SAFE_REGEX = /[^a-zA-Z0-9_-]/g;

function sanitizeHeaderValue(value: string): string {
  return value.replace(CONTROL_CHARS_REGEX, ' ').trim();
}

export function sanitizeTagValue(value: string): string {
  return value.replace(TAG_SAFE_REGEX, '_').slice(0, 256) || 'unknown';
}

function requireSesCredentials(config: AwsSesConfig): {
  accessKeyId: string;
  secretAccessKey: string;
  region: string;
} {
  if (!config.accessKeyId || !config.secretAccessKey) {
    throw new AwsSesError(
      'AWS SES credentials are not configured (AWS_SES_ACCESS_KEY_ID / AWS_SES_SECRET_ACCESS_KEY)',
      { code: 'SES_NOT_CONFIGURED' }
    );
  }
  return {
    accessKeyId: config.accessKeyId,
    secretAccessKey: config.secretAccessKey,
    region: config.region || 'eu-west-1',
  };
}

export async function sesRequest<TResponse>(params: {
  config: AwsSesConfig;
  method: 'GET' | 'POST';
  path: string;
  body?: Record<string, unknown>;
  fetchImpl?: SesFetchImplementation;
}): Promise<TResponse> {
  const creds = requireSesCredentials(params.config);
  const url = `https://email.${creds.region}.amazonaws.com${params.path}`;
  const serializedBody = params.body ? JSON.stringify(params.body) : '';
  const headers = signAwsRequest({
    method: params.method,
    url,
    region: creds.region,
    service: 'ses',
    accessKeyId: creds.accessKeyId,
    secretAccessKey: creds.secretAccessKey,
    body: serializedBody,
    headers: params.body ? { 'Content-Type': 'application/json' } : {},
  });

  const fetcher = params.fetchImpl ?? fetch;
  const response = await fetcher(url, {
    method: params.method,
    headers,
    ...(params.body ? { body: serializedBody } : {}),
  });

  const payload = (await response.json().catch(() => ({}))) as Record<
    string,
    unknown
  >;

  if (!response.ok) {
    const code =
      response.headers.get('x-amzn-errortype') ??
      (typeof payload.code === 'string' ? payload.code : undefined) ??
      (typeof payload.__type === 'string' ? payload.__type : undefined);
    const message =
      (typeof payload.message === 'string' && payload.message) ||
      (typeof payload.Message === 'string' && payload.Message) ||
      `AWS SES request failed (${response.status})`;
    throw new AwsSesError(message, { statusCode: response.status, code });
  }

  return payload as TResponse;
}

export async function createSesTenant({
  config,
  tenantName,
  fetchImpl,
}: {
  config: AwsSesConfig;
  tenantName: string;
  fetchImpl?: SesFetchImplementation;
}): Promise<{ tenantName: string; alreadyExisted: boolean }> {
  try {
    await sesRequest({
      config,
      method: 'POST',
      path: '/v2/email/tenants',
      body: { TenantName: sanitizeTagValue(tenantName) },
      fetchImpl,
    });
    return { tenantName, alreadyExisted: false };
  } catch (error) {
    if (
      error instanceof AwsSesError &&
      (error.statusCode === 409 ||
        error.code?.includes('AlreadyExistsException'))
    ) {
      return { tenantName, alreadyExisted: true };
    }
    throw error;
  }
}

export async function verifySesDomainIdentity({
  config,
  domain,
  configurationSetName,
  fetchImpl,
}: {
  config: AwsSesConfig;
  domain: string;
  configurationSetName?: string;
  fetchImpl?: SesFetchImplementation;
}): Promise<SesDomainIdentityResult> {
  const payload = await sesRequest<{
    VerifiedForSendingStatus?: boolean;
    DkimAttributes?: { Tokens?: string[] };
  }>({
    config,
    method: 'POST',
    path: '/v2/email/email-identities',
    body: {
      EmailIdentity: domain.trim().toLowerCase(),
      ...(configurationSetName
        ? { ConfigurationSetName: configurationSetName }
        : {}),
    },
    fetchImpl,
  });

  return {
    domain: domain.trim().toLowerCase(),
    verified: payload.VerifiedForSendingStatus === true,
    dkimTokens: payload.DkimAttributes?.Tokens ?? [],
  };
}

export async function getSesDomainIdentityStatus({
  config,
  domain,
  fetchImpl,
}: {
  config: AwsSesConfig;
  domain: string;
  fetchImpl?: SesFetchImplementation;
}): Promise<SesDomainIdentityResult> {
  const normalizedDomain = domain.trim().toLowerCase();
  const payload = await sesRequest<{
    VerifiedForSendingStatus?: boolean;
    DkimAttributes?: { Tokens?: string[] };
  }>({
    config,
    method: 'GET',
    path: `/v2/email/email-identities/${encodeURIComponent(normalizedDomain)}`,
    fetchImpl,
  });

  return {
    domain: normalizedDomain,
    verified: payload.VerifiedForSendingStatus === true,
    dkimTokens: payload.DkimAttributes?.Tokens ?? [],
  };
}

export async function sendSesEmail({
  config,
  fromAddress,
  fromName,
  replyTo,
  to,
  toName,
  subject,
  html,
  text,
  tenantName,
  configurationSetName,
  listUnsubscribeUrl,
  tags,
  fetchImpl,
}: SendSesEmailInput): Promise<{ messageId: string }> {
  const safeFromAddress = sanitizeHeaderValue(fromAddress);
  const safeFromName = fromName ? sanitizeHeaderValue(fromName) : undefined;
  const formattedFrom = safeFromName
    ? `${safeFromName} <${safeFromAddress}>`
    : safeFromAddress;
  const safeTo = sanitizeHeaderValue(to);
  const formattedTo = toName
    ? `${sanitizeHeaderValue(toName)} <${safeTo}>`
    : safeTo;

  const headers: Array<{ Name: string; Value: string }> = [];
  if (listUnsubscribeUrl) {
    headers.push(
      { Name: 'List-Unsubscribe', Value: `<${listUnsubscribeUrl}>` },
      { Name: 'List-Unsubscribe-Post', Value: 'List-Unsubscribe=One-Click' }
    );
  }

  const emailTags = tags
    ? Object.entries(tags).map(([Name, Value]) => ({
        Name: sanitizeTagValue(Name),
        Value: sanitizeTagValue(Value),
      }))
    : undefined;

  const effectiveConfigurationSet =
    configurationSetName ?? config.configurationSet;

  const payload = await sesRequest<{ MessageId?: string }>({
    config,
    method: 'POST',
    path: '/v2/email/outbound-emails',
    body: {
      FromEmailAddress: formattedFrom,
      Destination: { ToAddresses: [formattedTo] },
      ...(replyTo ? { ReplyToAddresses: [sanitizeHeaderValue(replyTo)] } : {}),
      ...(effectiveConfigurationSet
        ? { ConfigurationSetName: effectiveConfigurationSet }
        : {}),
      ...(tenantName ? { TenantName: sanitizeTagValue(tenantName) } : {}),
      ...(emailTags && emailTags.length > 0 ? { EmailTags: emailTags } : {}),
      Content: {
        Simple: {
          Subject: { Data: sanitizeHeaderValue(subject), Charset: 'UTF-8' },
          Body: {
            Html: { Data: html, Charset: 'UTF-8' },
            Text: { Data: text, Charset: 'UTF-8' },
          },
          ...(headers.length > 0 ? { Headers: headers } : {}),
        },
      },
    },
    fetchImpl,
  });

  if (!payload.MessageId) {
    throw new AwsSesError('AWS SES did not return MessageId');
  }

  return { messageId: payload.MessageId };
}
