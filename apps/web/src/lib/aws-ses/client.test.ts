import { describe, expect, it, vi } from 'vitest';
import type { AwsSesConfig } from '@/lib/aws-ses/config';
import {
  AwsSesError,
  createSesTenant,
  getSesDomainIdentityStatus,
  sendSesEmail,
  verifySesDomainIdentity,
} from './client';

const baseConfig: AwsSesConfig = {
  region: 'eu-west-1',
  accessKeyId: 'AKIAEXAMPLE123',
  secretAccessKey: 'secret-example-key',
  configurationSet: 'baci-marketing',
  configured: true,
};

describe('aws-ses client', () => {
  it('sends an email with TenantName, ConfigurationSetName, and RFC 8058 unsubscribe headers', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ MessageId: 'ses-msg-123' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    );

    const result = await sendSesEmail({
      config: baseConfig,
      fromAddress: 'hello@ogabassey.com',
      fromName: 'Ogabassey, Ltd.',
      replyTo: 'support@ogabassey.com',
      to: 'customer@example.com',
      toName: 'Ada "A" Okafor',
      subject: 'Santa is LIVE!',
      html: '<p>Hi Ada</p>',
      text: 'Hi Ada',
      tenantName: 'baci-ogabassey',
      listUnsubscribeUrl:
        'https://usebaci.com/api/webhooks/email-unsubscribe?token=abc',
      tags: { merchant_id: 'merchant-1', campaign_id: 'camp-1' },
      fetchImpl,
    });

    expect(result).toEqual({ messageId: 'ses-msg-123' });
    expect(fetchImpl.mock.calls[0]?.[0]).toBe(
      'https://email.eu-west-1.amazonaws.com/v2/email/outbound-emails'
    );

    const requestInit = fetchImpl.mock.calls[0]?.[1];
    const body = JSON.parse(String(requestInit?.body)) as Record<
      string,
      unknown
    >;
    expect(body.TenantName).toBe('baci-ogabassey');
    expect(body.ConfigurationSetName).toBe('baci-marketing');
    expect(body.FromEmailAddress).toBe(
      '"Ogabassey, Ltd." <hello@ogabassey.com>'
    );
    expect(body.Destination).toEqual({
      ToAddresses: ['"Ada \\"A\\" Okafor" <customer@example.com>'],
    });
    expect(body.ReplyToAddresses).toEqual(['support@ogabassey.com']);
    expect(
      (body.Content as { Simple: { Headers: unknown[] } }).Simple.Headers
    ).toEqual([
      {
        Name: 'List-Unsubscribe',
        Value: '<https://usebaci.com/api/webhooks/email-unsubscribe?token=abc>',
      },
      {
        Name: 'List-Unsubscribe-Post',
        Value: 'List-Unsubscribe=One-Click',
      },
    ]);
  });

  it('treats AlreadyExistsException (409) as idempotent success when creating a tenant', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ message: 'Tenant already exists' }), {
        status: 409,
        headers: { 'x-amzn-errortype': 'AlreadyExistsException' },
      })
    );

    const result = await createSesTenant({
      config: baseConfig,
      tenantName: 'baci-ogabassey',
      fetchImpl,
    });

    expect(result).toEqual({
      tenantName: 'baci-ogabassey',
      alreadyExisted: true,
    });
  });

  it('creates and checks domain DKIM identity status', async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            VerifiedForSendingStatus: false,
            DkimAttributes: { Tokens: ['tok1', 'tok2', 'tok3'] },
          }),
          { status: 200 }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            VerifiedForSendingStatus: true,
            DkimAttributes: { Tokens: ['tok1', 'tok2', 'tok3'] },
          }),
          { status: 200 }
        )
      );

    const created = await verifySesDomainIdentity({
      config: baseConfig,
      domain: 'Ogabassey.com',
      configurationSetName: 'baci-marketing',
      fetchImpl,
    });
    expect(created).toEqual({
      domain: 'ogabassey.com',
      verified: false,
      dkimTokens: ['tok1', 'tok2', 'tok3'],
    });

    const status = await getSesDomainIdentityStatus({
      config: baseConfig,
      domain: 'ogabassey.com',
      fetchImpl,
    });
    expect(fetchImpl.mock.calls[0]?.[0]).toBe(
      'https://email.eu-west-1.amazonaws.com/v2/email/identities'
    );
    expect(fetchImpl.mock.calls[1]?.[0]).toBe(
      'https://email.eu-west-1.amazonaws.com/v2/email/identities/ogabassey.com'
    );
    expect(status.verified).toBe(true);
  });

  it('throws AwsSesError when SES credentials are missing', async () => {
    await expect(
      sendSesEmail({
        config: { region: 'eu-west-1', configured: false },
        fromAddress: 'hello@ogabassey.com',
        to: 'customer@example.com',
        subject: 'Hi',
        html: '<p>Hi</p>',
        text: 'Hi',
      })
    ).rejects.toBeInstanceOf(AwsSesError);
  });
});
