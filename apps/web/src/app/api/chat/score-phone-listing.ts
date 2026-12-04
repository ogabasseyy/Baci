import { parsePhoneOptions } from './ogabassey-phone-options';

export function scorePhoneListing(
  name: string,
  selection: ReturnType<typeof parsePhoneOptions>
) {
  const listing = parsePhoneOptions(name);
  let score = 0;
  for (const key of ['storage', 'conditions', 'colors'] as const) {
    const wanted: Array<string | number> = selection[key];
    const offered: Array<string | number> = listing[key];
    if (!wanted.length || !offered.length) continue;
    if (!offered.some((option) => wanted.includes(option))) return null;
    score++;
  }
  return score;
}
