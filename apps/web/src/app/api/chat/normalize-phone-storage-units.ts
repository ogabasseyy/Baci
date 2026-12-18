const SMALL = [
  'zero',
  'one',
  'two',
  'three',
  'four',
  'five',
  'six',
  'seven',
  'eight',
  'nine',
  'ten',
  'eleven',
  'twelve',
  'thirteen',
  'fourteen',
  'fifteen',
  'sixteen',
  'seventeen',
  'eighteen',
  'nineteen',
];
const TENS = [
  'twenty',
  'thirty',
  'forty',
  'fifty',
  'sixty',
  'seventy',
  'eighty',
  'ninety',
];
const DIGIT = SMALL.slice(1, 10).join('|');
const UNDER_HUNDRED = `(?:${TENS.join('|')})(?:[ -]+(?:${DIGIT}))?|${SMALL.join('|')}`;
const UNDER_THOUSAND = `(?:${DIGIT})[ -]+hundred(?:[ -]+(?:and[ -]+)?(?:${UNDER_HUNDRED}))?|${UNDER_HUNDRED}`;
const SPOKEN_STORAGE = new RegExp(
  `\\b((?:${UNDER_HUNDRED})[ -]+thousand(?:[ -]+(?:and[ -]+)?(?:${UNDER_THOUSAND}))?|${UNDER_THOUSAND}|a)[ -]+([gt]b)\\b`,
  'gi'
);

export function normalizePhoneStorageUnits(text: string): string {
  return text
    .replace(/\b(giga|tera)bytes?\b/gi, (unit) =>
      unit[0].toLowerCase() === 'g' ? 'GB' : 'TB'
    )
    .replace(SPOKEN_STORAGE, (_, words: string, unit: string) => {
      let thousands = 0;
      let remainder = 0;
      for (const word of words.toLowerCase().split(/[ -]+/)) {
        if (word === 'hundred') remainder *= 100;
        else if (word === 'thousand') {
          thousands = remainder * 1000;
          remainder = 0;
        } else if (word !== 'and') {
          const small = SMALL.indexOf(word);
          remainder +=
            word === 'a'
              ? 1
              : small >= 0
                ? small
                : 20 + TENS.indexOf(word) * 10;
        }
      }
      return `${thousands + remainder} ${unit}`;
    });
}
