import { describe, expect, it } from 'vitest';
import {
  buildUnsubscribeUrl,
  renderCampaignForRecipient,
} from './campaign-tenant';

describe('campaign-tenant helpers', () => {
  it('builds signed unsubscribe URLs and interpolates recipient merge fields', () => {
    const config = {
      region: 'eu-west-1',
      unsubscribeSecret: 'unsub-secret-32-chars-minimum-1234',
      configured: true,
    };
    const url = buildUnsubscribeUrl(config, {
      email: 'ada@example.com',
      merchantId: 'merchant-1',
      campaignId: 'camp-1',
    });
    expect(url).toContain('/api/webhooks/email-unsubscribe?token=');

    const { rendered } = renderCampaignForRecipient({
      config,
      campaign: {
        id: 'camp-1',
        subject: 'Hi {{first_name}}',
        html_body: '<p>{{first_name}}</p><a href="{{unsubscribe_url}}">U</a>',
        text_body: '{{first_name}} {{unsubscribe_url}}',
      },
      merchantId: 'merchant-1',
      storeName: 'Ogabassey',
      recipientEmail: 'ada@example.com',
      recipientName: 'Ada Obi',
    });
    expect(rendered.subject).toBe('Hi Ada');
    expect(rendered.html).toContain('/api/webhooks/email-unsubscribe?token=');
  });
});
