const STORAGE = /\b(\d{1,4}(?:\.\d+)?)\s*([gt]b)\b/gi;
const COLOR =
  /\b((?:black|white|natural|desert|blue)\s+titanium|(?:midnight|sierra|sky|ocean|pacific)\s+blue|(?:midnight|alpine|forest)\s+green|deep\s+purple|cosmic\s+orange|(?:phantom|midnight|obsidian)\s+black|(?:phantom|cloud)\s+white|(?:space|storm)\s+gr[ae]y|midnight|starlight|obsidian|porcelain|hazel|mint|lilac|coral|burgundy|rose\s+gold|black|white|silver|gold|green|yellow|purple|blue|red|pink|gray|grey|graphite|lavender|orange|teal|bronze|cream)\b/gi;
const COLOR_VALUE = String.raw`[\p{L}]+(?:[ -](?!(?:brand\s+new|new|used|open[ -]?box|with|and|in|or|please|thanks)\b)[\p{L}]+){0,2}`;
const EXPLICIT_COLORS = new RegExp(
  String.raw`\bcolou?rs?\s*[:=]\s*(${COLOR_VALUE}(?:\s+or\s+${COLOR_VALUE})*)`,
  'iu'
);
const EXTERNAL_MEDIA = String.raw`(?:micro[ -]?sd(?:\s+cards?)?|sd\s+cards?|memory\s+cards?|external\s+(?:storage|drives?)|(?:(?:video|audio|photo)\s+)?(?:files?|recordings?))`;
const MEDIA_BEFORE_CAPACITY = new RegExp(
  String.raw`\b${EXTERNAL_MEDIA}\s*(?:(?:of\s+)?up\s+to\s+|of\s+|at\s+most\s+|[:=-]\s*)?$`,
  'i'
);
const MEDIA_AFTER_CAPACITY = new RegExp(
  String.raw`^\s*(?:of\s+|[-–]\s*)?${EXTERNAL_MEDIA}\b`,
  'i'
);
const TECHNICAL_COLOR_PHRASE =
  /^[\s-]+(?:light|balance|noise|pixels?|levels?|lines?|tint|shift|eye|screen\s+(?:of|issue))\b/i;
const NEW_CONDITION =
  /\b(?:brand[ -]+new|new(?!\s+(?:features?|specs?|specifications?|upgrades?|improvements?|changes?|updates?|processors?|chipsets?|cameras?|batter(?:y|ies)|displays?|colors?|colours?)\b))\b/i;
const USED_CONDITION =
  /\b(?:used(?!\s+(?:as(?![ -]is\b|\s+well\s+as\s+(?:brand[ -]+new|new|open[ -]?box)\b)|in|by|for|on|to|with)\b)|pre[ -]?owned|second[ -]?hand)\b/i;
const USED_WITH_CONDITION =
  /\bused\s+in\s+(?:very\s+)?(?:good|fair|excellent|poor|mint|working|like[ -]+new)\s+condition(?=\s*(?:$|[.,!?:])|\s+(?:please|under|below|within|and|with)\b)/i;

function isExternalCapacity(before: string, after: string) {
  return MEDIA_BEFORE_CAPACITY.test(before) || MEDIA_AFTER_CAPACITY.test(after);
}

export function hasExternalPhoneCapacity(text: string) {
  return Array.from(text.matchAll(STORAGE)).some((match) =>
    isExternalCapacity(
      text.slice(0, match.index),
      text.slice(match.index + match[0].length)
    )
  );
}

export function parsePhoneOptions(text: string) {
  const capacities = [...text.matchAll(STORAGE)];
  const storage = capacities.flatMap((match, index) => {
    const before = text.slice(0, match.index);
    const end = match.index + match[0].length;
    const after = text.slice(end);
    const next = capacities[index + 1];
    const isSmallGb = match[2].toLowerCase() === 'gb' && Number(match[1]) <= 32;
    const compactRam =
      isSmallGb &&
      next &&
      !/\bstorage\s*[:=-]?\s*$/i.test(before) &&
      /^(?:\s+|\s*[+/]\s*)$/.test(text.slice(end, next.index)) &&
      (next[2].toLowerCase() === 'tb' ||
        (Number(next[1]) >= 32 && Number(next[1]) > Number(match[1])));
    if (
      compactRam ||
      isExternalCapacity(before, after) ||
      /\bram\s*[:=-]?\s*$/i.test(before) ||
      /^\s*(?:of\s+)?ram\b/i.test(after) ||
      (isSmallGb &&
        (/\bmemory\s*[:=-]?\s*$/i.test(before) ||
          /^\s*(?:of\s+)?memory\b/i.test(after)))
    )
      return [];
    return [Number(match[1]) * (match[2].toLowerCase() === 'tb' ? 1024 : 1)];
  });
  const explicitColors = EXPLICIT_COLORS.exec(text)?.[1];
  const colors = (
    explicitColors
      ? explicitColors.split(/\s+or\s+/i)
      : [...text.matchAll(COLOR)].flatMap((match) =>
          TECHNICAL_COLOR_PHRASE.test(text.slice(match.index + match[0].length))
            ? []
            : [match[0]]
        )
  ).map((color) => color.toLowerCase().replace('grey', 'gray'));
  const conditions = [
    ...(NEW_CONDITION.test(
      text.replace(/\b(?:what(?:['’]s|\s+is)\s+|like[ -]+)new\b/gi, '')
    )
      ? ['new']
      : []),
    ...(USED_CONDITION.test(text) || USED_WITH_CONDITION.test(text)
      ? ['used']
      : []),
    ...(/\bopen[ -]?box\b/i.test(text) ? ['open_box'] : []),
  ];
  return { storage, colors, conditions };
}
