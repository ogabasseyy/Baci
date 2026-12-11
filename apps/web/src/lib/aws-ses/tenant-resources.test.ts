import { describe, expect, it, vi } from 'vitest';
import type { AwsSesConfig } from './config';
import {
  associateSesTenantResource,
  associateSesTenantSendingResources,
  buildSesResourceArn,
} from './tenant-resources';

const BASE_CONFIG: AwsSesConfig = {
  region: 'eu-west-1',
  accountId: '123456789012',
  accessKeyId: 'AKIAEXAMPLE123456789',
  secretAccessKey: 'secret-example-key-1234567890',
  configurationSet: 'baci-marketing-events',
  configured: true,
};

describe('SES tenant resource association', () => {
  it('builds valid SES identity and configuration-set ARNs', () => {
    expect(
      buildSesResourceArn({
        region: 'eu-west-1',
        accountId: '123456789012',
        resourceType: 'identity',
        resourceName: 'ogabassey.com',
      })
    ).toBe('arn:aws:ses:eu-west-1:123456789012:identity/ogabassey.com');

    expect(
      buildSesResourceArn({
        region: 'eu-west-1',
        accountId: '123456789012',
        resourceType: 'configuration-set',
        resourceName: 'baci-marketing-events',
      })
    ).toBe(
      'arn:aws:ses:eu-west-1:123456789012:configuration-set/baci-marketing-events'
    );
  });

  it('associates both sending identity and configuration set with the tenant', async () => {
    const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
    const fetchImpl = vi.fn(
      async (input: string | URL | Request, init?: RequestInit) => {
        calls.push({
          url: String(input),
          body: JSON.parse(String(init?.body ?? '{}')) as Record<
            string,
            unknown
          >,
        });
        return new Response('{}', { status: 200 });
      }
    );

    const result = await associateSesTenantSendingResources({
      config: BASE_CONFIG,
      tenantName: 'baci-ogabassey-6b5cb8',
      sendingDomain: 'Ogabassey.com',
      fetchImpl,
    });

    expect(result.associatedArns).toEqual([
      'arn:aws:ses:eu-west-1:123456789012:identity/ogabassey.com',
      'arn:aws:ses:eu-west-1:123456789012:configuration-set/baci-marketing-events',
    ]);
    expect(calls).toHaveLength(2);
    expect(calls[0]?.url).toBe(
      'https://email.eu-west-1.amazonaws.com/v2/email/tenants/resources'
    );
    expect(calls[0]?.body).toEqual({
      TenantName: 'baci-ogabassey-6b5cb8',
      ResourceArn: 'arn:aws:ses:eu-west-1:123456789012:identity/ogabassey.com',
    });
    expect(calls[1]?.body).toEqual({
      TenantName: 'baci-ogabassey-6b5cb8',
      ResourceArn:
        'arn:aws:ses:eu-west-1:123456789012:configuration-set/baci-marketing-events',
    });
  });

  it('treats AlreadyExistsException as idempotent success', async () => {
    const fetchImpl = vi.fn(async () => {
      return new Response(
        JSON.stringify({ message: 'Association already exists' }),
        {
          status: 409,
          headers: { 'x-amzn-errortype': 'AlreadyExistsException' },
        }
      );
    });

    const result = await associateSesTenantResource({
      config: BASE_CONFIG,
      tenantName: 'baci-ogabassey-6b5cb8',
      resourceArn: 'arn:aws:ses:eu-west-1:123456789012:identity/ogabassey.com',
      fetchImpl,
    });

    expect(result.alreadyAssociated).toBe(true);
  });

  it('throws when AWS account ID or configuration set is missing', async () => {
    await expect(
      associateSesTenantSendingResources({
        config: { ...BASE_CONFIG, accountId: undefined },
        tenantName: 'baci-ogabassey-6b5cb8',
        sendingDomain: 'ogabassey.com',
      })
    ).rejects.toThrow('AWS_SES_ACCOUNT_ID');

    await expect(
      associateSesTenantSendingResources({
        config: { ...BASE_CONFIG, configurationSet: undefined },
        tenantName: 'baci-ogabassey-6b5cb8',
        sendingDomain: 'ogabassey.com',
      })
    ).rejects.toThrow('AWS_SES_CONFIGURATION_SET');
  });
});
