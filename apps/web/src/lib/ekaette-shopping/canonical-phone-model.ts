import { matchOgabasseyPhoneModels } from '@/app/api/chat/match-ogabassey-phone-models';
export function canonicalPhoneModel(value: string) {
  const matches = matchOgabasseyPhoneModels(value);
  const [one] = matches;
  return matches.length === 1 && one.start === 0 && one.end === value.length
    ? one.model
    : undefined;
}
