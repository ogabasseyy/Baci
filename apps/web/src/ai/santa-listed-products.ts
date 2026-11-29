const escapeRegExp = (text: string) =>
  text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * The one listed product whose whole name the message writes. A shorter name
 * inside a longer one's words is the same mention; written on its own as well
 * ("MacBook and MacBook Air") it is a second product. Two different products
 * name neither, so the team is never told the wrong one.
 */
export function listedProductNamedIn(
  message: string,
  names: readonly string[]
): string | undefined {
  const mentions = names.flatMap((listed) => {
    const name = listed.trim();
    if (!name) return [];
    const written = new RegExp(
      String.raw`(?<![\p{L}\p{N}])${escapeRegExp(name)}(?![\p{L}\p{N}])`,
      'giu'
    );
    return Array.from(message.matchAll(written), (match) => ({
      name: listed,
      start: match.index,
      end: match.index + match[0].length,
    }));
  });
  const separate = mentions.filter(
    (mention) =>
      !mentions.some(
        (other) =>
          other.start <= mention.start &&
          other.end >= mention.end &&
          other.end - other.start > mention.end - mention.start
      )
  );
  const [first] = separate;
  return separate.every((mention) => mention.name === first?.name)
    ? first?.name
    : undefined;
}

/**
 * Removes a listed model number ("3310" in "Nokia 3310", "4090" in "RTX
 * 4090") where it follows the same word as in the product's name, so it is
 * not read as money. The same digits anywhere else are left alone.
 */
export function withoutListedModelNumbers(
  text: string,
  names: readonly string[]
): string {
  const models = new Map<string, [string, string]>();
  for (const name of names) {
    for (const match of name.matchAll(/(?=\b([a-z]+)[\s-]+(\d{4,})\b)/gi)) {
      const [word = '', number = ''] = [match[1], match[2]];
      models.set(`${word} ${number}`.toLowerCase(), [word, number]);
    }
  }
  let cleaned = text;
  for (const [word, number] of models.values()) {
    cleaned = cleaned.replace(
      new RegExp(
        String.raw`\b(${word})[\s-]*${number}(?![\p{L}\p{N}]|[.,]\d)`,
        'giu'
      ),
      '$1'
    );
  }
  return cleaned;
}
