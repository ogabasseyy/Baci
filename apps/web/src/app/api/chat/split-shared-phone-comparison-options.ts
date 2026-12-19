import { matchOgabasseyPhoneModels } from './match-ogabassey-phone-models';

const SHARED_CLAUSE =
  /\b(?:both|each)\s+(?:[^,;.!?]|[,.](?=\d))+?(?=\s+(?:and|but|while)\s+(?:the\s+)?(?:first|second|former|latter)\b|[;!?]|[,.](?!\d)|$)/gi;

export function splitSharedPhoneComparisonOptions(text: string) {
  const shared: string[] = [];
  const scoped = text.replace(
    SHARED_CLAUSE,
    (clause: string, start: number) => {
      if (
        /\bcompare\s+$/i.test(text.slice(Math.max(0, start - 30), start)) ||
        matchOgabasseyPhoneModels(clause).length
      )
        return clause;
      shared.push(clause);
      // Keep model offsets usable when the callers split the individual operands.
      return ' '.repeat(clause.length);
    }
  );
  return { scoped, shared: shared.join('; ') };
}
