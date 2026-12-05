import { isVerifiedChatSource } from './is-verified-chat-source';

it.each([
  ['https://support.apple.com/111831!', true],
  ['https://support.google.com/pixelphone/answer/7158570', true],
  ['https://www.google.com/search', false],
  ['https://support.apple.com.evil.org/111831', false],
  ['https://support.apple.com:8080/111831', false],
  ['https://a:b@support.apple.com/111831', false],
  ['https://support.apple.com/111831#details', false],
  ['https://support.apple.com/111831?next=elsewhere', false],
  ['not a link', false],
])('checks the manufacturer source %s', (url, expected) => {
  expect(isVerifiedChatSource(url)).toBe(expected);
});
