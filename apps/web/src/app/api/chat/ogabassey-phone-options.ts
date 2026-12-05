import { normalizeCatalogModelPunctuation } from './fast-catalog-language';
import { getPhoneOptionAttachment } from './get-phone-option-attachment';
import { isExternalPhoneCapacityAt } from './is-external-phone-capacity-at';
import { matchOgabasseyPhoneModels } from './match-ogabassey-phone-models';

const STORAGE =
  /\b((?:\d{1,5}(?:\.\d+)?\s*\/\s*)*\d{1,5}(?:\.\d+)?)\s*([gt]b)\b/gi;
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

function normalizeStorageUnits(text: string): string {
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
const COLOR =
  /\b((?:black|white|natural|desert|blue)\s+titanium|(?:midnight|sierra|sky|ocean|pacific|sapphire)\s+blue|(?:midnight|alpine|forest|jade)\s+green|deep\s+purple|cosmic\s+orange|(?:phantom|midnight|obsidian|onyx)\s+black|(?:phantom|cloud)\s+white|(?:space|storm)\s+gr[ae]y|midnight|starlight|obsidian|porcelain|hazel|mint|lilac|coral|burgundy|rose\s+gold|black|white|silver|gold|green|yellow|purple|blue|red|pink|gray|grey|graphite|lavender|orange|teal|bronze|cream)\b/gi;
const COLOR_STOP_WORD = String.raw`(?:brand\s+new|new|used|open[ -]?box|with|and|in|or|please|thanks|under|below|within)\b`;
const COLOR_STOP = new RegExp(COLOR_STOP_WORD, 'iu');
const COLOR_VALUE = String.raw`(?!${COLOR_STOP_WORD})[\p{L}]+(?:[ -](?!${COLOR_STOP_WORD})[\p{L}]+){0,2}`;
const COLOR_SEPARATOR = String.raw`(?:,\s*(?:(?:or|and)\s+)?|\s+(?:or|and)\s+)`;
const EXPLICIT_COLORS = new RegExp(
  String.raw`\bcolou?rs?\s*[:=]\s*(${COLOR_VALUE}(?:${COLOR_SEPARATOR}${COLOR_VALUE})*)`,
  'iu'
);
const TECHNICAL_COLOR_PHRASE =
  /^[\s-]+(?:flags?|light|balance|noise|pixels?|levels?|lines?|tint|shift|eye|screen\s+(?:of|issue))\b/i;
const MONOCHROME_PHOTOGRAPHY =
  /\bblack(?:[ -]+and[ -]+|\s*&\s*)white\s+(?:photograph\w*|photos?|images?|portraits?)\b/gi;
const NEW_CONDITION =
  /\b(?:brand[ -]+new|new(?!\s+(?:features?|specs?|specifications?|upgrades?|improvements?|changes?|updates?|processors?|chipsets?|cameras?|batter(?:y|ies)|displays?|colors?|colours?)\b))\b/gi;
const NEW_BEFORE_MODEL = /\b(?:brand[ -]+)?new\s+(?:apple\s+)?$/i;
const MODEL_FEATURE =
  /^\s*(?:['’]s\s+)?\s+(?:features?|specs?|specifications?|upgrades?|improvements?|changes?|updates?|processors?|chipsets?|cameras?|batter(?:y|ies)|displays?|screens?|colors?|colours?)\b/i;
const USED_CONDITION =
  /\b(?:used(?!\s+(?:as(?![ -]is\b|\s+well\s+as\s+(?:brand[ -]+new|new|open[ -]?box)\b)|in|by|for|on|to|with)\b)|pre[ -]?owned|second[ -]?hand|like[ -]+new)\b/gi;
const USED_WITH_CONDITION =
  /\bused\s+in\s+(?:very\s+)?(?:good|fair|excellent|poor|mint|working|like[ -]+new)\s+condition(?=\s*(?:$|[.,!?:])|\s+(?:please|under|below|within|and|with)\b)/gi;
const OPEN_BOX_CONDITION = /\bopen[ -]?box\b/gi;
const LIKE_VERB_BEFORE_NEW =
  /(?:\b(?:would|will|i|we|you|they)\s+|['’]d\s+)like\s+(?=new\b)/gi;
const USED_AS_VERB =
  /\b(?:(?:i|we|they|he|she)(?:['’](?:ve|d|s)|\s+(?:have|has|had))?(?:\s+(?:previously|already|always|never|once|only))*\s+used|used(?=\s+(?:an?|the|my|our|your)\b))\b/gi;
const AXIS = '(storage|capacity|colou?rs?|condition)';
const CLEAR_AXIS = new RegExp(
  String.raw`\b(?:(?:any|whatever|(?:don['’]t|do not)\s+care\s+about(?:\s+the)?)\s+${AXIS}|${AXIS}\s+(?:doesn['’]t|does not)\s+matter)\b`,
  'gi'
);

function omitPhoneOptions(text: string) {
  return normalizeStorageUnits(text)
    .replace(STORAGE, ' ')
    .replace(COLOR, ' ')
    .replace(
      /\b(?:brand[ -]+new|new|like[ -]+new|used|pre[ -]?owned|second[ -]?hand|open[ -]?box)\b/gi,
      ' '
    );
}

function readAttachedFinish(
  text: string,
  start: number,
  finish: string,
  attached: (start: number, end: number) => boolean
) {
  const end = start + finish.length;
  if (attached(start, end)) return [finish];
  // Keep a full finish name like “Frosted Coral” together when it is
  // explicitly chosen. The base colour may belong to a different variant.
  const modifier = /\bin\s+(?:the\s+)?([\p{L}]+(?:[ -][\p{L}]+)?)\s+$/iu.exec(
    text.slice(Math.max(0, start - 48), start)
  );
  if (!modifier || COLOR_STOP.test(modifier[1])) return [];
  const modifiedStart =
    start - modifier[0].length + modifier[0].lastIndexOf(modifier[1]);
  return attached(modifiedStart, end) ? [text.slice(modifiedStart, end)] : [];
}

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

export function parseRequestedPhoneOptions(text: string) {
  return parsePhoneOptions(text, true);
}

export function parsePhoneOptions(text: string, requireAttachment = false) {
  const storageText = normalizeStorageUnits(text);
  const storageAttached = requireAttachment
    ? getPhoneOptionAttachment(storageText, omitPhoneOptions)
    : undefined;
  const capacities = [...storageText.matchAll(STORAGE)];
  const storage = capacities.flatMap((match, index) => {
    const before = storageText.slice(0, match.index);
    const end = match.index + match[0].length;
    const after = storageText.slice(end);
    if (storageAttached && !storageAttached(match.index, end)) return [];
    const next = capacities[index + 1];
    const values = match[1].split('/').map(Number);
    const amount = values[values.length - 1];
    const gb = match[2].toLowerCase() === 'gb';
    const isSmallGb = gb && amount <= 32;
    const explicitStorage = /\bstorage\s*[:=-]?\s*$/i.test(before);
    const compactRam =
      isSmallGb &&
      next &&
      !explicitStorage &&
      /^(?:\s+|\s*[+/]\s*)$/.test(storageText.slice(end, next.index)) &&
      (next[2].toLowerCase() === 'tb' ||
        (Number.parseFloat(next[1]) >= 16 &&
          Number.parseFloat(next[1]) > amount));
    if (
      compactRam ||
      isExternalPhoneCapacityAt(before, after) ||
      /\bram\s*[:=-]?\s*$/i.test(before) ||
      /^\s*(?:of\s+)?ram\b/i.test(after) ||
      (isSmallGb &&
        (/\bmemory\s*[:=-]?\s*$/i.test(before) ||
          /^\s*(?:of\s+)?memory\b/i.test(after)))
    )
      return [];
    // In an unlabeled compact pair like 8/128GB, the first value is RAM.
    const storageValues =
      gb &&
      !explicitStorage &&
      values.length === 2 &&
      values[0] <= 32 &&
      values[0] < amount
        ? [amount]
        : values;
    return storageValues.map((value) => value * (gb ? 1 : 1024));
  });
  const colorText = text.replace(MONOCHROME_PHOTOGRAPHY, ' ');
  const colorAttached = requireAttachment
    ? getPhoneOptionAttachment(colorText, omitPhoneOptions)
    : undefined;
  const explicitColors = EXPLICIT_COLORS.exec(colorText)?.[1];
  const colors = (
    explicitColors
      ? explicitColors.split(new RegExp(COLOR_SEPARATOR, 'iu'))
      : [...colorText.matchAll(COLOR)].flatMap((match) => {
          if (
            TECHNICAL_COLOR_PHRASE.test(
              colorText.slice(match.index + match[0].length)
            )
          )
            return [];
          return colorAttached
            ? readAttachedFinish(
                colorText,
                match.index,
                match[0],
                colorAttached
              )
            : [match[0]];
        })
  ).map((color) => color.toLowerCase().replace('grey', 'gray'));
  const conditionText = normalizeCatalogModelPunctuation(text)
    .replace(LIKE_VERB_BEFORE_NEW, ' ')
    .replace(USED_AS_VERB, ' ');
  // In “new iPhone 15 features”, the adjective modifies the features.
  const conditionChoice = matchOgabasseyPhoneModels(conditionText)
    .reverse()
    .reduce((choice, { start, end }) => {
      const prefix = conditionText.slice(0, start);
      const adjective = NEW_BEFORE_MODEL.exec(prefix);
      if (!adjective || !MODEL_FEATURE.test(conditionText.slice(end)))
        return choice;
      return `${choice.slice(0, adjective.index)} ${choice.slice(start)}`;
    }, conditionText);
  const conditions = [
    ...(mentionsCondition(
      conditionChoice.replace(
        /\b(?:what(?:['’]s|\s+is)\s+|like[ -]+)new\b/gi,
        ''
      ),
      NEW_CONDITION,
      requireAttachment
    )
      ? ['new']
      : []),
    ...(mentionsCondition(conditionText, USED_CONDITION, requireAttachment) ||
    mentionsCondition(conditionText, USED_WITH_CONDITION, requireAttachment)
      ? ['used']
      : []),
    ...(mentionsCondition(text, OPEN_BOX_CONDITION, requireAttachment)
      ? ['open_box']
      : []),
  ];
  const cleared = [
    ...new Set(
      [...text.matchAll(CLEAR_AXIS)].map(([, leading, trailing]) => {
        const axis = (leading ?? trailing).toLowerCase();
        if (axis.startsWith('colo')) return 'colors' as const;
        return axis === 'condition'
          ? ('conditions' as const)
          : ('storage' as const);
      })
    ),
  ];
  return {
    storage,
    colors,
    conditions,
    ...(cleared.length ? { cleared } : {}),
  };
}

function mentionsCondition(
  text: string,
  pattern: RegExp,
  requireAttachment: boolean
) {
  const matches = text.matchAll(pattern);
  if (!requireAttachment) return !matches.next().done;
  const attach = getPhoneOptionAttachment(text, omitPhoneOptions);
  return Array.from(matches).some((match) =>
    attach(match.index, match.index + match[0].length)
  );
}
