import { expect, it } from 'vitest';
import { getOgabasseyPhoneSpecTopic } from '@/app/api/chat/get-ogabassey-phone-spec-topic';
import { phoneShoppingSpecTopics } from './phone-shopping-spec-topics';

it.each([
  ['How good is its camera?', 'camera'],
  ['Does it support a microSD card?', 'expandable_storage'],
  ['What are the battery specs?', 'battery'],
  ['Does it support eSIM?', 'sim'],
] as const)('aligns detected topics and planner priorities for %s', (question, priority) => {
  expect(getOgabasseyPhoneSpecTopic(question)).toBe(
    phoneShoppingSpecTopics[priority]
  );
});
