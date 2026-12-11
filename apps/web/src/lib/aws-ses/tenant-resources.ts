import 'server-only';

import type { AwsSesConfig } from '@/lib/aws-ses/config';
import {
  AwsSesError,
  getSesDomainIdentityStatus,
  type SesFetchImplementation,
  sanitizeTagValue,
  sesRequest,
} from './client';

export type SesResourceType = 'identity' | 'configuration-set';

export function buildSesResourceArn({
  region,
  accountId,
  resourceType,
  resourceName,
}: {
  region: string;
  accountId: string;
  resourceType: SesResourceType;
  resourceName: string;
}): string {
  const normalizedRegion = region.trim() || 'eu-west-1';
  const normalizedAccountId = accountId.trim();
  const normalizedName = resourceName.trim();
  if (!/^\d{12}$/.test(normalizedAccountId)) {
    throw new AwsSesError(
      'AWS SES tenant resource association requires a valid 12-digit AWS account ID (AWS_SES_ACCOUNT_ID or AWS_SES_SNS_TOPIC_ARN)',
      { code: 'SES_ACCOUNT_ID_REQUIRED' }
    );
  }
  if (!normalizedName) {
    throw new AwsSesError(`AWS SES ${resourceType} name cannot be empty`, {
      code: 'SES_RESOURCE_NAME_REQUIRED',
    });
  }
  return `arn:aws:ses:${normalizedRegion}:${normalizedAccountId}:${resourceType}/${normalizedName}`;
}

export async function associateSesTenantResource({
  config,
  tenantName,
  resourceArn,
  fetchImpl,
}: {
  config: AwsSesConfig;
  tenantName: string;
  resourceArn: string;
  fetchImpl?: SesFetchImplementation;
}): Promise<{
  tenantName: string;
  resourceArn: string;
  alreadyAssociated: boolean;
}> {
  const normalizedTenant = sanitizeTagValue(tenantName);
  try {
    await sesRequest({
      config,
      method: 'POST',
      path: '/v2/email/tenants/resources',
      body: {
        TenantName: normalizedTenant,
        ResourceArn: resourceArn,
      },
      fetchImpl,
    });
    return {
      tenantName: normalizedTenant,
      resourceArn,
      alreadyAssociated: false,
    };
  } catch (error) {
    if (
      error instanceof AwsSesError &&
      (error.statusCode === 409 ||
        error.code?.includes('AlreadyExistsException'))
    ) {
      return {
        tenantName: normalizedTenant,
        resourceArn,
        alreadyAssociated: true,
      };
    }
    throw error;
  }
}

export async function associateSesTenantSendingResources({
  config,
  tenantName,
  sendingDomain,
  fallbackDomain,
  fetchImpl,
}: {
  config: AwsSesConfig;
  tenantName: string;
  sendingDomain: string;
  fallbackDomain?: string;
  fetchImpl?: SesFetchImplementation;
}): Promise<{ associatedArns: string[] }> {
  if (!config.accountId) {
    throw new AwsSesError(
      'AWS SES tenant provisioning requires AWS_SES_ACCOUNT_ID (or AWS_SES_SNS_TOPIC_ARN) to associate sending identities and configuration sets',
      { code: 'SES_ACCOUNT_ID_REQUIRED' }
    );
  }
  if (!config.configurationSet) {
    throw new AwsSesError(
      'AWS SES tenant provisioning requires AWS_SES_CONFIGURATION_SET to associate a configuration set before sending',
      { code: 'SES_CONFIGURATION_SET_REQUIRED' }
    );
  }

  const uniqueDomains = Array.from(
    new Set(
      [sendingDomain, fallbackDomain]
        .filter((value): value is string => typeof value === 'string')
        .map((value) => value.trim().toLowerCase())
        .filter(Boolean)
    )
  );
  const identityArns = uniqueDomains.map((domain) =>
    buildSesResourceArn({
      region: config.region,
      accountId: config.accountId as string,
      resourceType: 'identity',
      resourceName: domain,
    })
  );
  const configSetArn = buildSesResourceArn({
    region: config.region,
    accountId: config.accountId,
    resourceType: 'configuration-set',
    resourceName: config.configurationSet,
  });

  const allArns = [...identityArns, configSetArn];
  for (const resourceArn of allArns) {
    await associateSesTenantResource({
      config,
      tenantName,
      resourceArn,
      fetchImpl,
    });
  }

  return { associatedArns: allArns };
}

export async function ensureSenderDomainAssociated({
  config,
  tenantName,
  tenantSendingDomain,
  fromAddress,
  fetchImpl,
}: {
  config: AwsSesConfig;
  tenantName: string;
  tenantSendingDomain?: string | null;
  fromAddress: string;
  fetchImpl?: SesFetchImplementation;
}): Promise<void> {
  const fromDomain = fromAddress.split('@')[1]?.trim().toLowerCase();
  if (
    !config.configured ||
    !config.accountId ||
    !config.configurationSet ||
    !fromDomain ||
    fromDomain === tenantSendingDomain?.trim().toLowerCase()
  ) {
    return;
  }
  await associateSesTenantSendingResources({
    config,
    tenantName,
    sendingDomain: fromDomain,
    fetchImpl,
  });
}

export async function isDomainVerifiedInSes({
  config,
  domain,
  fetchImpl,
}: {
  config: AwsSesConfig;
  domain: string;
  fetchImpl?: SesFetchImplementation;
}): Promise<boolean> {
  if (!config.configured) {
    return false;
  }
  try {
    const status = await getSesDomainIdentityStatus({
      config,
      domain,
      fetchImpl,
    });
    return status.verified === true;
  } catch {
    return false;
  }
}
