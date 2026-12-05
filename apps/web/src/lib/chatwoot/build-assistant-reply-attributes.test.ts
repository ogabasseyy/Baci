import { expect, it } from 'vitest';
import { buildAssistantReplyAttributes } from './build-assistant-reply-attributes';
import { projectMerchantInboxMessage } from './merchant-inbox-projection';

it('stores structured shopping context without changing assistant text', () => {
  const state = { version: 1 as const, targets: [], budget: null };
  const reply = {
    reply: 'Check the available options.',
    confidence: 0.9,
    needsHuman: false,
  };
  expect(
    buildAssistantReplyAttributes({ ok: true, reply, shoppingState: state })
  ).toEqual({ ekaette_shopping_state: state });
  expect(buildAssistantReplyAttributes({ ok: true, reply })).toBeUndefined();
});

it('reads state only from an assistant-authored Chatwoot message', () => {
  const state = { version: 1 as const, targets: [], budget: null };
  const raw = {
    id: 9,
    created_at: 1700000000,
    content: 'Check the current options.',
    content_attributes: { ekaette_shopping_state: state },
    sender: { type: 'agent_bot' },
  };
  expect(
    projectMerchantInboxMessage({ ...raw, message_type: 1 })?.shoppingState
  ).toEqual(state);
  expect(
    projectMerchantInboxMessage({ ...raw, message_type: 0 })?.shoppingState
  ).toBeUndefined();
});
