// A parent may compare several configurations. Never substitute a number
// inside a comparison, where it could change a price or another device's spec.
const capacity =
  /\b\d+(?:\.\d+)?\s*(?:TB|GB|MB)\b(?!\s+(?:(?:of|physical|unified|system)\s+)*(?:RAM|memory|VRAM)\b)/gi;
const drive =
  /^\d{1,5}(?:\.\d{1,3})?\s*(?:TB|GB|MB)(?:\s+(?:SSD|HDD|UFS|NVMe|PCIe|Gen\d|M\.2|eMMC|\(upgradable\)))*$/i;

export function variantStorageDescription(
  description: string,
  storage?: unknown
) {
  if (typeof storage !== 'string') return description;
  const value = storage.trim().replace(/\s+/g, ' ');
  if (
    !value ||
    value.length > 80 ||
    !value.split('+').every((part) => drive.test(part.trim()))
  )
    return description;
  const sentences = description.split(/(?<=[.!?])\s+|[\r\n]+/);
  const normalized = (text: string) => text.replace(/\s/g, '').toLowerCase();
  const medium = (text: string) =>
    text.match(/\b(?:SSD|HDD|UFS|eMMC)\b/i)?.[0]?.toLowerCase();
  const selected = value.split('+').map((part) => ({
    size: normalized(part.match(capacity)?.[0] ?? ''),
    medium: medium(part),
  }));
  const remaining = sentences.flatMap((sentence) => {
    // Only change explicit storage claims. RAM, downloads, data plans and
    // other measurements may use the same units.
    if (
      !/\d\s*(?:GB|TB|MB)\s+(?:(?:internal|of)\s+)?(?:storage|SSD|HDD|ROM)\b|\bstorage(?: capacity)?\s*[:=-]?\s*\d/i.test(
        sentence
      )
    )
      return [sentence];
    const sizes = Array.from(sentence.matchAll(capacity));
    if (
      !sizes.length ||
      (sizes.length === selected.length &&
        sizes.every((match, i) => {
          const option = selected[i];
          if (!option || normalized(match[0]) !== option.size) return false;
          const suffix = sentence
            .slice(match.index + match[0].length)
            .match(
              /^\s+(?:(?:NVMe|PCIe|Gen\d|M\.2)\s+)*(?:SSD|HDD|UFS|eMMC)\b/i
            );
          return (
            !suffix || !option.medium || medium(suffix[0]) === option.medium
          );
        }))
    )
      return [sentence];
    if (
      /\b(?:microSD|expandable|cloud storage|external storage)\b/i.test(
        sentence
      ) &&
      sizes.length === 1 &&
      !/\d\s*(?:GB|TB|MB)\s+storage/i.test(sentence)
    )
      return [sentence];
    // Preserve the other specs in the storefront's generated configuration list.
    if (
      /\bconfigured with\b/i.test(sentence) &&
      sizes.length === 1 &&
      /^\d+\s*(?:GB|TB|MB)$/i.test(value) &&
      /, \d+\s*(?:GB|TB|MB) storage,/i.test(sentence)
    ) {
      return [
        sentence.replace(
          /, \d+\s*(?:GB|TB|MB) storage,/i,
          `, ${value} storage,`
        ),
      ];
    }
    return [];
  });
  if (remaining.length === sentences.length)
    return remaining.every((s, i) => s === sentences[i])
      ? description
      : remaining.join(' ');
  return [`Selected storage: ${value}.`, ...remaining].join(' ').trim();
}
