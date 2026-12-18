import { describe, expect, it } from 'vitest';
import { renderEmailMergeFields, resolveFirstName } from './merge-fields';

describe('resolveFirstName', () => {
  it('extracts the first whitespace-delimited token and falls back cleanly', () => {
    expect(resolveFirstName('Ada Obi')).toBe('Ada');
    expect(resolveFirstName('  Tunde   Bakare  ')).toBe('Tunde');
    expect(resolveFirstName('')).toBe('there');
    expect(resolveFirstName(null)).toBe('there');
    expect(resolveFirstName(undefined)).toBe('there');
  });
});

describe('renderEmailMergeFields', () => {
  it('renders recipient, store, Santa voucher, and unsubscribe fields across subject, html, and text', () => {
    const result = renderEmailMergeFields(
      {
        subject:
          '{{first_name}}, {{store_name}} stamped your {{wished_product}}',
        html: '<p>Hi {{full_name}} ({{email}})</p><p>{{approved_price}} — {{savings_amount}}</p><a href="{{unsubscribe_url}}">Unsubscribe</a>',
        text: 'Hi {{first_name}} ({{full_name}}) at {{store_name}}: {{wished_product}} for {{approved_price}} ({{savings_amount}}). Unsub: {{unsubscribe_url}}',
      },
      {
        recipientName: 'Ada Obi',
        recipientEmail: 'ada@example.com',
        storeName: 'Ogabassey',
        wishedProduct: 'iPhone 16 Pro Max',
        approvedPrice: '₦1,850,000',
        savingsAmount: 'Save ₦200,000',
        unsubscribeUrl:
          'https://ogabassey.com/api/webhooks/email-unsubscribe?token=abc',
      }
    );

    expect(result.subject).toBe(
      'Ada, Ogabassey stamped your iPhone 16 Pro Max'
    );
    expect(result.html).toContain('Hi Ada Obi (ada@example.com)');
    expect(result.html).toContain('₦1,850,000 — Save ₦200,000');
    expect(result.html).toContain(
      'href="https://ogabassey.com/api/webhooks/email-unsubscribe?token=abc"'
    );
    expect(result.text).toContain('Hi Ada (Ada Obi) at Ogabassey');
  });

  it('uses safe defaults when optional fields are missing and rejects unsafe unsubscribe URLs', () => {
    const result = renderEmailMergeFields(
      {
        subject: 'Hello {{first_name}}',
        html: '<p>{{full_name}}</p><a href="{{unsubscribe_url}}">Unsub</a>',
        text: '{{first_name}} | {{full_name}} | {{unsubscribe_url}}',
      },
      {
        recipientName: '   ',
        unsubscribeUrl: 'javascript:alert(1)',
      }
    );

    expect(result.subject).toBe('Hello there');
    expect(result.html).toContain('<p>Valued Customer</p>');
    expect(result.html).toContain('href="https://ogabassey.com/unsubscribe"');
    expect(result.html).not.toContain('javascript:');
    expect(result.text).toContain(
      'there | Valued Customer | https://ogabassey.com/unsubscribe'
    );
  });

  it('escapes XSS payloads in HTML while keeping plain text readable and strips CR/LF in subjects', () => {
    const result = renderEmailMergeFields(
      {
        subject: 'Deal for {{first_name}} on {{wished_product}}',
        html: '<p>Hi {{full_name}} — {{wished_product}}</p>',
        text: 'Hi {{full_name}} — {{wished_product}}',
      },
      {
        recipientName: '<script>alert("xss")</script>\r\nBcc:evil@attacker.com',
        wishedProduct: 'MacBook\nAir<img src=x onerror=alert(1)>',
      }
    );

    expect(result.subject).not.toMatch(/[\r\n]/);
    expect(result.html).not.toContain('<script>');
    expect(result.html).not.toContain('<img');
    expect(result.html).toContain('&lt;script&gt;');
    expect(result.text).toContain('MacBook\nAir');
  });
});
