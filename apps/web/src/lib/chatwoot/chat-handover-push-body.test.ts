import { describe, expect, it } from 'vitest';
import {
  HANDOVER_PUSH_BODY,
  handoverPushBody,
} from './chat-handover-push-body';

describe('handoverPushBody', () => {
  it('keeps the fixed wording when the handover has no summary', () => {
    expect(handoverPushBody('')).toBe(HANDOVER_PUSH_BODY);
    expect(handoverPushBody('   ')).toBe(HANDOVER_PUSH_BODY);
  });

  it('uses a summary the assistant gave, such as a Santa wish', () => {
    expect(handoverPushBody('Santa wish: Demo Phone X at ₦70,000.')).toBe(
      'Santa wish: Demo Phone X at ₦70,000.'
    );
  });
});
