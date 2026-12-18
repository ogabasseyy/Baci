import { describe, expect, it } from 'vitest';
import {
  buildPolicyRenewalUpdatePayload,
  hostedFlowUpdateColumns,
  normalizeMyCoverHostedLink,
} from './webhook-hosted-flows';

describe('MyCover hosted flow helpers', () => {
  it('keeps only HTTPS MyCover hosted links', () => {
    expect(normalizeMyCoverHostedLink('https://mycover.ai/purchase?q=1')).toBe(
      'https://mycover.ai/purchase?q=1'
    );
    expect(
      normalizeMyCoverHostedLink('https://forms.mycover.ai/purchase?q=1')
    ).toBe('https://forms.mycover.ai/purchase?q=1');
    expect(normalizeMyCoverHostedLink('http://mycover.ai/purchase?q=1')).toBe(
      null
    );
    expect(normalizeMyCoverHostedLink('https://evil.test/purchase?q=1')).toBe(
      null
    );
  });

  it('does not re-arm activation reminders when the inspection URL is replayed', () => {
    const update = hostedFlowUpdateColumns(
      { inspection_link: 'https://mycover.ai/purchase?q=inspect' },
      {
        inspection_link: 'https://mycover.ai/purchase?q=inspect',
        inspection_status: 'pending',
      }
    );

    expect(update).toEqual({
      inspection_link: 'https://mycover.ai/purchase?q=inspect',
    });
  });

  it('re-arms activation reminders when the inspection URL changes', () => {
    const update = hostedFlowUpdateColumns(
      { inspection_link: 'https://mycover.ai/purchase?q=new' },
      {
        inspection_link: 'https://mycover.ai/purchase?q=old',
        inspection_status: 'pending',
      }
    );

    expect(update).toEqual({
      activation_reminder_sent_at: null,
      inspection_link: 'https://mycover.ai/purchase?q=new',
      inspection_status: 'pending',
    });
  });

  it('does not reopen a completed inspection when the URL is rotated', () => {
    const update = hostedFlowUpdateColumns(
      { inspection_link: 'https://mycover.ai/purchase?q=new' },
      {
        inspection_link: 'https://mycover.ai/purchase?q=old',
        inspection_status: 'completed',
      }
    );

    // Only the (new) link is written; status stays completed and no reminder
    // is re-armed.
    expect(update).toEqual({
      inspection_link: 'https://mycover.ai/purchase?q=new',
    });
  });

  it('marks last_renewal_status completed and clears last_renewal_request_id only when completing pending renewal', () => {
    const completedUpdate = buildPolicyRenewalUpdatePayload(
      {},
      {
        status: 'active',
        policy_expiry_date: '2026-12-30T00:00:00Z',
        inspection_link: null,
        inspection_status: 'completed',
      },
      '2027-12-30T00:00:00Z',
      'active',
      { completePendingRenewal: true }
    );

    expect(completedUpdate).toMatchObject({
      status: 'active',
      policy_expiry_date: '2027-12-30T00:00:00Z',
      expiry_reminder_sent_at: null,
      last_renewal_status: 'completed',
      last_renewal_request_id: null,
    });

    const nonCompletingUpdate = buildPolicyRenewalUpdatePayload(
      {},
      {
        status: 'active',
        policy_expiry_date: '2028-12-30T00:00:00Z',
        inspection_link: null,
        inspection_status: 'completed',
      },
      '2027-12-30T00:00:00Z',
      'active'
    );

    expect(nonCompletingUpdate).not.toHaveProperty('last_renewal_status');
    expect(nonCompletingUpdate).not.toHaveProperty('last_renewal_request_id');
    expect(nonCompletingUpdate).not.toHaveProperty('policy_expiry_date');
    expect(nonCompletingUpdate).not.toHaveProperty('expiry_reminder_sent_at');
  });
});
