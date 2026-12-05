import { normalizeCatalogModelPunctuation } from './fast-catalog-language';
import { matchOgabasseyPhoneModels } from './match-ogabassey-phone-models';

const EXCLUSION =
  /\b(?:no|not|never|don['’]t|doesn['’]t|dislike|hate|avoid(?:ing)?|exclude|except|besides|other\s+than|(?:anything|any\s+\w+|everything|all)\s+but)\s+(?:(?:want|need|like|take|be|have|show|me|an?|the|apple|in|with)\s+)*$/i;
const OPTION_LINK = /^\s+(?:(?:in|with)\s+(?:the\s+)?)?$/i;

export function isPhoneOptionExcluded(prefix: string) {
  const scope = normalizeCatalogModelPunctuation(prefix.slice(-80));
  if (EXCLUSION.test(scope)) return true;
  const model = matchOgabasseyPhoneModels(scope).at(-1);
  return Boolean(
    model &&
      OPTION_LINK.test(scope.slice(model.end)) &&
      EXCLUSION.test(scope.slice(0, model.start))
  );
}
