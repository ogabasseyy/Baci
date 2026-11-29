/**
 * Santa is no longer asked to write `ACTION:ASK_TEAM|PRODUCT:<name>|PRICE:<n>`:
 * any wish involving money without a store-checked price goes to a person by
 * itself. A model that still writes the line is read only so the line never
 * reaches the shopper and the product it names can go in the team's note.
 */
const TEAM_REQUEST_SOURCE = String.raw`ACTION:ASK_TEAM\|PRODUCT:((?:(?!ACTION:).)+?)\|PRICE:[^\n]*`;
const TEAM_REQUEST_GLOBAL = new RegExp(TEAM_REQUEST_SOURCE, 'gi');

/** The product names in any ASK_TEAM lines. */
export function parseSantaTeamRequests(text: string): string[] {
  return Array.from(text.matchAll(TEAM_REQUEST_GLOBAL))
    .map((match) => (match[1] ?? '').trim())
    .filter(Boolean);
}

export function stripSantaTeamRequests(text: string): string {
  return text
    .replace(TEAM_REQUEST_GLOBAL, '')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\s+([.,!?;:])/g, '$1')
    .trim();
}
