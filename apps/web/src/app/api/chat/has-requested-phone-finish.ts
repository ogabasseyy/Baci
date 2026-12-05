import { getPhoneOptionAttachment } from './get-phone-option-attachment';
import { omitPhoneOptions } from './omit-phone-options';

export function hasRequestedPhoneFinish(text: string, finish: string) {
  if (!/^[\p{L} -]{2,32}$/u.test(finish)) return false;
  const expected = finish.toLowerCase().match(/\p{L}+/gu);
  if (!expected) return false;
  const attach = getPhoneOptionAttachment(text, omitPhoneOptions);
  const words = Array.from(text.matchAll(/\p{L}+/gu));
  return words.some((first, index) => {
    let end = first.index;
    for (const [offset, expectedWord] of expected.entries()) {
      const next = words[index + offset];
      if (!next || !/^[ -]*$/.test(text.slice(end, next.index))) return false;
      const actual = next[0].toLowerCase();
      if (
        actual !== expectedWord &&
        !(expectedWord === 'gray' && actual === 'grey')
      )
        return false;
      end = next.index + next[0].length;
    }
    return attach(first.index, end);
  });
}
