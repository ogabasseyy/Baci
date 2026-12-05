import { expect, it } from 'vitest';
import { getOgabasseyPhoneSpecTopic } from './get-ogabassey-phone-spec-topic';

it.each([
  ['Better for photos?', 'camera specifications'],
  ['Which lasts longer on battery?', 'battery and charging specifications'],
  [
    'Compare charging speed of iPhone 15 and Galaxy S24',
    'battery and charging specifications',
  ],
  [
    'Which charges faster, iPhone 15 or Galaxy S24?',
    'battery and charging specifications',
  ],
  ['How does the reverse wireless charging speed compare?', null],
  ['Are there any red flags with the iPhone 15?', null],
  [
    'Can the iPhone 15 charge without a cable?',
    'battery and charging specifications',
  ],
  ['Show me a used iPhone 15 with at least 90% battery health', undefined],
  ['What is battery health on the iPhone 15?', null],
  ['Does it have 8GB RAM?', 'processor and memory specifications'],
  ['Does iPhone 15 support memory cards?', 'expandable storage support'],
  ['Does the Galaxy A16 take a microSD?', 'expandable storage support'],
  ['Compare memory card and RAM support', null],
  ['What is the refresh rate?', 'display specifications'],
  ['Does it support eSIM?', 'SIM and eSIM support'],
  ['Is it water resistant?', 'water resistance rating'],
  ['Is it 5G?', 'key technical specifications'],
  ['Does it have Face ID?', undefined],
])('routes the specification question %s', (prompt, topic) => {
  expect(getOgabasseyPhoneSpecTopic(prompt)).toBe(topic);
});
