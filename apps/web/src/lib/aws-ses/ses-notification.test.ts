import { describe, expect, it } from 'vitest';
import { parseSesNotificationPayload } from './ses-notification';

describe('SES notification payloads', () => {
  it('parses SES Bounce, Complaint, and Delivery notifications', () => {
    const bounce = parseSesNotificationPayload(
      JSON.stringify({
        eventType: 'Bounce',
        mail: {
          messageId: 'ses-b-1',
          tags: { merchant_id: ['27b30595-1234-4321-a9a1-0a1b2c3d4e5f'] },
        },
        bounce: {
          bounceType: 'Permanent',
          bouncedRecipients: [{ emailAddress: 'Hard@Example.com' }],
        },
      })
    );
    expect(bounce).toEqual({
      eventType: 'Bounce',
      messageId: 'ses-b-1',
      merchantIdTag: '27b30595-1234-4321-a9a1-0a1b2c3d4e5f',
      isPermanent: true,
      recipients: ['hard@example.com'],
    });

    const complaint = parseSesNotificationPayload(
      JSON.stringify({
        notificationType: 'Complaint',
        mail: { messageId: 'ses-c-1' },
        complaint: {
          complainedRecipients: [{ emailAddress: 'Spam@Example.com' }],
        },
      })
    );
    expect(complaint).toEqual({
      eventType: 'Complaint',
      messageId: 'ses-c-1',
      recipients: ['spam@example.com'],
    });

    const delivery = parseSesNotificationPayload(
      JSON.stringify({
        eventType: 'Delivery',
        mail: { messageId: 'ses-d-1' },
        delivery: { recipients: ['Ok@Example.com'] },
      })
    );
    expect(delivery).toEqual({
      eventType: 'Delivery',
      messageId: 'ses-d-1',
      recipients: ['ok@example.com'],
    });
  });
});
