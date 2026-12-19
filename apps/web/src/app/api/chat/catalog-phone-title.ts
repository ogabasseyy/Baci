import { catalogConnectivity } from './fast-catalog-language';
import { matchOgabasseyPhoneModels } from './match-ogabassey-phone-models';
import { parsePhoneOptions } from './ogabassey-phone-options';
import { omitPhoneOptions } from './omit-phone-options';

// Only a manufacturer corresponding to the canonical catalogue family
// may precede the model. Never strip arbitrary words from a title.
const manufacturer = new Map([
  ['iphone', 'apple'],
  ['galaxy', 'samsung'],
  ['pixel', 'google'],
  ['redmi', 'xiaomi'],
  ['poco', 'xiaomi'],
  ['tecno', 'tecno'],
  ['infinix', 'infinix'],
  ['realme', 'realme'],
  ['itel', 'itel'],
]);

// A product title can identify a model without proving that the shopper
// selected any of the options included in its name.
export function catalogPhoneTitle(name: string) {
  const models = matchOgabasseyPhoneModels(name);
  if (models.length !== 1) return;
  const prefix = name.slice(0, models[0].start).trim().toLowerCase();
  if (prefix && prefix !== manufacturer.get(models[0].model.split(' ')[0]))
    return;
  const suffix = name.slice(models[0].end).trim();
  if (suffix) {
    const parsed = parsePhoneOptions(suffix);
    if (
      /[\p{L}\p{N}]/u.test(omitPhoneOptions(suffix)) ||
      !(
        parsed.storage.length ||
        parsed.colors.length ||
        parsed.conditions.length
      )
    )
      return;
  }
  return { model: models[0].model, suffix };
}

// Call after connectivity verification. A title qualifier is not a model
// suffix, and cannot be removed from the actual listing presented to users.
export function verifiedOfferModel(name: string) {
  return catalogPhoneTitle(catalogConnectivity(name).operand.trim())?.model;
}
