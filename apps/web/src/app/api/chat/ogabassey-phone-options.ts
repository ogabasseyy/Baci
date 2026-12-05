import { ekaettePhoneOptionPatterns } from '@/config/ekaette-phone-option-patterns';
import { analyzeFastCatalogBudget } from './fast-catalog-budget';
import { normalizeCatalogModelPunctuation } from './fast-catalog-language';
import { getPhoneOptionAttachment } from './get-phone-option-attachment';
import { isExternalPhoneCapacityAt } from './is-external-phone-capacity-at';
import { isPhoneOptionExcluded } from './is-phone-option-excluded';
import { matchOgabasseyPhoneModels } from './match-ogabassey-phone-models';
import { NEW_PHONE_CONDITION } from './new-phone-condition-pattern';
import { normalizePhoneStorageUnits } from './normalize-phone-storage-units';
import { omitPhoneOptions } from './omit-phone-options';
import { readPhoneStorageBounds } from './read-phone-storage-bounds';

const COLOR_LABEL = /\bcolou?rs?\s*[:=]/iu;
const COLOR_STOP_WORD = String.raw`(?:brand\s+new|new|used|open[ -]?box|with|and|in|or|not|except|please|thanks|under|below|within|colou?rs?(?=\s*[:=]))\b`;
const COLOR_STOP = new RegExp(COLOR_STOP_WORD, 'iu');
const COLOR_VALUE = String.raw`(?!${COLOR_STOP_WORD})[\p{L}]+(?:[ -](?!${COLOR_STOP_WORD})[\p{L}]+){0,2}`;
const COLOR_SEPARATOR = String.raw`(?:,\s*(?:(?:or|and)\s+)?|\s+(?:or|and)\s+)`;
const EXPLICIT_COLORS = new RegExp(
  String.raw`${COLOR_LABEL.source}\s*(${COLOR_VALUE}(?:${COLOR_SEPARATOR}${COLOR_VALUE})*)`,
  'giu'
);
const CONTINUED_COLOR_LIST = /^\s*(?:,\s*(?:or|and)?|or|and)\s*$/i;
const TECHNICAL_COLOR_PHRASE =
  /^[\s-]+(?:flags?|light|balance|noise|pixels?|levels?|lines?|tint|shift|eye|screen\s+(?:of|issue))\b/i;
const MONOCHROME_PHOTOGRAPHY =
  /\bblack(?:[ -]+and[ -]+|\s*&\s*)white\s+(?:photograph\w*|photos?|images?|portraits?)\b/gi;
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

function readExplicitColors(
  text: string,
  attached: ReturnType<typeof getPhoneOptionAttachment> | undefined
) {
  const masked = matchOgabasseyPhoneModels(text)
    .reverse()
    .reduce(
      (value, { start, end }) =>
        value.slice(0, start) + ' '.repeat(end - start) + value.slice(end),
      text
    );
  let previousEnd = 0;
  let previouslyExcluded = false;
  return [...masked.matchAll(EXPLICIT_COLORS)].flatMap((match) => {
    const end = match.index + match[0].length;
    const excluded =
      isPhoneOptionExcluded(text.slice(0, match.index)) ||
      (previouslyExcluded &&
        CONTINUED_COLOR_LIST.test(text.slice(previousEnd, match.index)));
    previousEnd = end;
    previouslyExcluded = excluded;
    if (excluded || (attached && !attached(match.index, end))) return [];
    return match[1].split(new RegExp(COLOR_SEPARATOR, 'iu'));
  });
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

export function parsePhoneOptions(text: string, requireAttachment = false) {
  const storageText = normalizePhoneStorageUnits(text);
  const storageBounds = readPhoneStorageBounds(storageText);
  const storageAttached = requireAttachment
    ? getPhoneOptionAttachment(storageText, omitPhoneOptions)
    : undefined;
  const capacities = [
    ...storageText.matchAll(ekaettePhoneOptionPatterns.storage),
  ];
  const storage = capacities.flatMap((match, index) => {
    if (storageBounds.has(match.index)) return [];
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
  const colorText = normalizeCatalogModelPunctuation(text).replace(
    MONOCHROME_PHOTOGRAPHY,
    ' '
  );
  const colorAttached = requireAttachment
    ? getPhoneOptionAttachment(colorText, (clause) =>
        omitPhoneOptions(
          analyzeFastCatalogBudget(clause.replace(EXPLICIT_COLORS, ' '))
            .searchText
        )
      )
    : undefined;
  const colors = (
    COLOR_LABEL.test(colorText)
      ? readExplicitColors(colorText, colorAttached)
      : [...colorText.matchAll(ekaettePhoneOptionPatterns.color)].flatMap(
          (match) => {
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
          }
        )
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
      NEW_PHONE_CONDITION,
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
