export interface AwsSesConfig {
  region: string;
  accountId?: string;
  accessKeyId?: string;
  secretAccessKey?: string;
  configurationSet?: string;
  snsTopicArn?: string;
  unsubscribeSecret?: string;
  configured: boolean;
}

const AWS_ACCOUNT_ID_REGEX = /^\d{12}$/;
const SNS_ARN_ACCOUNT_REGEX = /^arn:aws[^:]*:sns:[^:]+:(\d{12}):/;

function extractAccountIdFromArn(arn: string | undefined): string | undefined {
  if (!arn) return undefined;
  const match = SNS_ARN_ACCOUNT_REGEX.exec(arn);
  return match?.[1];
}

function isBrowserRuntime(): boolean {
  return typeof window !== 'undefined';
}

function trimmed(value: string | undefined): string | undefined {
  const next = value?.trim();
  return next ? next : undefined;
}

function isValidHttpsOrLocalhostUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    if (parsed.protocol === 'https:') return true;
    return (
      parsed.protocol === 'http:' &&
      (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1')
    );
  } catch {
    return false;
  }
}

export function getAwsSesConfig(): AwsSesConfig {
  if (isBrowserRuntime()) {
    throw new Error('AWS SES configuration cannot be accessed on the client');
  }
  const region = trimmed(process.env.AWS_SES_REGION) ?? 'eu-west-1';
  const accessKeyId = trimmed(process.env.AWS_SES_ACCESS_KEY_ID);
  const secretAccessKey = trimmed(process.env.AWS_SES_SECRET_ACCESS_KEY);
  const configurationSet = trimmed(process.env.AWS_SES_CONFIGURATION_SET);
  const snsTopicArn = trimmed(process.env.AWS_SES_SNS_TOPIC_ARN);
  const rawAccountId = trimmed(process.env.AWS_SES_ACCOUNT_ID);
  const accountId =
    (rawAccountId && AWS_ACCOUNT_ID_REGEX.test(rawAccountId)
      ? rawAccountId
      : undefined) ?? extractAccountIdFromArn(snsTopicArn);
  const unsubscribeSecret = trimmed(process.env.AWS_SES_UNSUBSCRIBE_SECRET);

  return {
    region,
    accountId,
    accessKeyId,
    secretAccessKey,
    configurationSet,
    snsTopicArn,
    unsubscribeSecret,
    configured: Boolean(accessKeyId && secretAccessKey),
  };
}

export function getEmailCampaignWorkerTriggerUrl(): string | undefined {
  if (isBrowserRuntime()) {
    throw new Error(
      'EMAIL_CAMPAIGN_WORKER_TRIGGER_URL cannot be accessed on the client'
    );
  }
  const url = trimmed(process.env.EMAIL_CAMPAIGN_WORKER_TRIGGER_URL);
  return url && isValidHttpsOrLocalhostUrl(url) ? url : undefined;
}

export function getEmailCampaignWorkerTriggerSecret(): string | undefined {
  if (isBrowserRuntime()) {
    throw new Error(
      'EMAIL_CAMPAIGN_WORKER_TRIGGER_SECRET cannot be accessed on the client'
    );
  }
  return trimmed(process.env.EMAIL_CAMPAIGN_WORKER_TRIGGER_SECRET);
}

export function getEmailCampaignWorkerBatchSize(): number {
  if (isBrowserRuntime()) {
    throw new Error(
      'EMAIL_CAMPAIGN_WORKER_BATCH_SIZE cannot be accessed on the client'
    );
  }
  const raw = Number(process.env.EMAIL_CAMPAIGN_WORKER_BATCH_SIZE);
  if (Number.isInteger(raw) && raw > 0 && raw <= 500) {
    return raw;
  }
  return 200;
}

export function getEmailCampaignWorkerPaceMs(): number {
  if (isBrowserRuntime()) {
    throw new Error(
      'EMAIL_CAMPAIGN_WORKER_PACE_MS cannot be accessed on the client'
    );
  }
  const raw = process.env.EMAIL_CAMPAIGN_WORKER_PACE_MS;
  if (raw !== undefined && raw.trim() !== '') {
    const parsed = Number(raw);
    if (Number.isInteger(parsed) && parsed >= 0 && parsed <= 5000) {
      return parsed;
    }
  }
  return 1000;
}

export function getEmailCampaignWorkerMaxBatches(): number {
  if (isBrowserRuntime()) {
    throw new Error(
      'EMAIL_CAMPAIGN_WORKER_MAX_BATCHES cannot be accessed on the client'
    );
  }
  const raw = Number(process.env.EMAIL_CAMPAIGN_WORKER_MAX_BATCHES);
  if (Number.isInteger(raw) && raw > 0 && raw <= 100) {
    return raw;
  }
  return 10;
}

export function getRootDomain(): string {
  return trimmed(process.env.NEXT_PUBLIC_ROOT_DOMAIN) ?? 'usebaci.com';
}

export function getZeptoMailFromDomain(): string {
  return trimmed(process.env.ZEPTOMAIL_FROM_DOMAIN) ?? 'usebaci.com';
}
