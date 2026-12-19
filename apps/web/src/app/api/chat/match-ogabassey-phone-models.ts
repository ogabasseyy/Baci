import { normalizeCatalogModelPunctuation } from './fast-catalog-language';

const MODEL =
  /\b(?:(?:apple\s+)?iphone\s*(?:[456]s|5c|\d{1,2}(?:e\b)?|xr|xs|x)(?:[ -]*pro[ -]*max\b|\b(?:[ -]+(?:pro|max|plus|mini|air|\d+(?:st|nd|rd|th)\s+gen)\b)?)|(?:samsung\s+)?galaxy\s*(?:[samf]\s*\d{1,2}[se]?|z\s*(?:fold|flip)\s*\d{1,2})(?:[ -]*(?:ultra|plus|fe|edge|lite)\b|\b\+?)|samsung\s+(?:[samf]\s*\d{1,2}[se]?|z\s*(?:fold|flip)\s*\d{1,2})(?:[ -]*(?:ultra|plus|fe|edge|lite)\b|\b\+?)|s\d{2}[ -]*(?:ultra|plus|fe|edge)\b|(?:google\s+)?pixel\s*\d{1,2}(?:a\b)?(?:xl\b|\b(?:[ -]+(?:pro\s+(?:xl|fold)|pro|xl|fold)\b)?))/gi;
const IPHONE_SE =
  /\b(?:apple\s+)?iphone\s*se\b(?:[ -]*\(?[ ]*(?:20\d{2}|\d+(?:st|nd|rd|th)?\s+gen(?:eration)?|[1-3](?!\s*[gt]b\b))\b\)?)?/gi;
const IPHONE_SE_YEARS: Record<string, string> = {
  '1': '2016',
  '2': '2020',
  '3': '2022',
};
const SAMSUNG_NETWORK_EDITION = /^[ -]+(5g|lte|4g(?:[ -]+lte)?)\b/i;
const INFINIX_SMART_HD = /^[ -]+hd\b/i;
// Samsung ships these flagship models with 5G across their network editions.
const GALAXY_STANDARD_5G =
  /^galaxy (?:s2[1-6](?: plus| ultra)?|s2[13456] fe|s25 edge)$/;
const GALAXY_NOTE =
  /\b(?:samsung\s+(?:galaxy\s+)?|galaxy\s+)note\s*\d{1,2}\b(?:[ -]*(?:ultra|plus|fe|lite)\b|\+)?/gi;

// Require a recognisable phone family and model number for these brands.
const LOCAL_MODEL =
  /\b(?:(?:tecno\s+)?(?:camon|spark|pova|phantom\s+[vx])\s*\d{1,3}[a-z]?|infinix\s+(?:(?:note|hot|smart|zero|gt)\s*\d{1,3}[a-z]?|zero[ -]+flip)|(?:xiaomi\s+)?(?:redmi(?:\s+note)?\s*\d{1,3}[a-z]?|redmi\s*a\s*\d{1,3}[a-z]?|poco\s*[cfmx]\s*\d{1,3}[a-z]?)|(?:realme|itel)\s+[acgpnst]\s*\d{1,3}[a-z]?)\b(?:[ -]+(?:pro[ -]+plus|ultra|pro|max|plus|lite|premier)\b)?\+?(?:[ -]+[45]g\b)?/gi;

function canonicalModel(value: string): string {
  return value
    .toLowerCase()
    .replace(/\b(?:apple|google|samsung|xiaomi)\s+/g, '')
    .replace(/^note(?=\s*\d)/, 'galaxy note')
    .replace(/^(?=z\s*(?:fold|flip))/, 'galaxy ')
    .replace(/\bz\s*(fold|flip)\s*(?=\d)/g, 'z $1 ')
    .replace(/^(?=camon|spark|pova|phantom)/, 'tecno ')
    .replace(/^(?!galaxy|iphone|pixel)(?=[samf]\s*\d)/, 'galaxy ')
    .replace(/\+/g, ' plus')
    .replace(/\b(iphone|pixel|galaxy|fold|flip)\s*(?=\d)/g, '$1 ')
    .replace(/^(iphone \d{1,2})[ -]*pro[ -]*max\b/, '$1 pro max')
    .replace(/\b(pixel \d{1,2})(?=xl\b)/g, '$1 ')
    .replace(
      /\b(camon|spark|pova|phantom\s+[vx]|note|hot|smart|zero|gt|redmi)\s*(?=\d)/g,
      '$1 '
    )
    .replace(/\bredmi\s*a\s*(?=\d)/g, 'redmi a')
    .replace(/\b(poco)\s*([cfmx])\s*(?=\d)/g, '$1 $2')
    .replace(/\b((?:realme|itel)\s+[acgpnst])\s+(?=\d)/g, '$1')
    .replace(/\b([samf])\s+(?=\d)/g, '$1')
    .replace(/\b([samf]\d{1,2}s?)(?=(?:ultra|plus|fe|edge|lite)\b)/g, '$1 ')
    .replace(/[()]/g, ' ')
    .replace(/^iphone\s*se\b/, 'iphone se')
    .replace(/[ -]+/g, ' ')
    .trim()
    .replace(/^iphone 10$/, 'iphone x')
    .replace(
      /^iphone se (\d+)(?:(?:st|nd|rd|th)? gen(?:eration)?)?$/,
      (model, generation: string) =>
        IPHONE_SE_YEARS[generation]
          ? `iphone se ${IPHONE_SE_YEARS[generation]}`
          : model
    );
}

export function matchOgabasseyPhoneModels(text: string) {
  const normalized = normalizeCatalogModelPunctuation(text);
  return [
    ...normalized.matchAll(MODEL),
    ...normalized.matchAll(IPHONE_SE),
    ...normalized.matchAll(GALAXY_NOTE),
    ...normalized.matchAll(LOCAL_MODEL),
  ]
    .sort((left, right) => left.index - right.index)
    .map((match) => {
      const model = canonicalModel(match[0]);
      const end = match.index + match[0].length;
      const hd = /^infinix smart 9$/.test(model)
        ? INFINIX_SMART_HD.exec(normalized.slice(end))
        : null;
      if (hd)
        return {
          model: `${model} hd`,
          start: match.index,
          end: end + hd[0].length,
        };
      const edition = model.startsWith('galaxy ')
        ? SAMSUNG_NETWORK_EDITION.exec(normalized.slice(end))
        : null;
      return {
        model: modelWithNetworkEdition(model, edition?.[1]),
        start: match.index,
        end: end + (edition?.[0].length ?? 0),
      };
    });
}

function modelWithNetworkEdition(model: string, edition?: string) {
  if (!edition) return model;
  if (!/^5g$/i.test(edition)) return `${model} lte`;
  return GALAXY_STANDARD_5G.test(model) ? model : `${model} 5g`;
}
