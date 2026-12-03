const STORAGE = /\b(\d{1,4})\s*([gt]b)\b/gi;
const COLOR =
  /\b(black|white|silver|gold|green|yellow|purple|blue|red|pink|gray|grey|graphite|lavender|orange|teal|bronze|cream)\b/gi;

export function parsePhoneOptions(text: string) {
  const storage = [...text.matchAll(STORAGE)].flatMap((match) => {
    const before = text.slice(0, match.index);
    const after = text.slice(match.index + match[0].length);
    if (
      /\bram\s*[:=-]?\s*$/i.test(before) ||
      /^\s*(?:of\s+)?ram\b/i.test(after)
    )
      return [];
    return [Number(match[1]) * (match[2].toLowerCase() === 'tb' ? 1024 : 1)];
  });
  const colors = [...text.matchAll(COLOR)].map(([color]) =>
    color.toLowerCase().replace('grey', 'gray')
  );
  const conditions = [
    ...(/\b(?:brand[ -]+new|new)\b/i.test(text) ? ['new'] : []),
    ...(/\b(?:used|pre[ -]?owned|second[ -]?hand)\b/i.test(text)
      ? ['used']
      : []),
    ...(/\bopen[ -]?box\b/i.test(text) ? ['open_box'] : []),
  ];
  return { storage, colors, conditions };
}
