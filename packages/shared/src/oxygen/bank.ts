import { z } from 'zod';

const base = { workflowId: z.uuid() };
export const oxygenBankRequestSchema = z.discriminatedUnion('action', [
  z.object({ ...base, action: z.literal('banks') }).strict(),
  z
    .object({
      ...base,
      action: z.literal('resolve'),
      bank_code: z.string().regex(/^\d{3,10}$/),
      account_number: z.string().regex(/^\d{10}$/),
    })
    .strict(),
]);
export const oxygenBankListSchema = z.object({
  banks: z
    .array(
      z.object({
        name: z.string().trim().min(1).max(150),
        code: z.string().regex(/^\d{3,10}$/),
      })
    )
    .min(1)
    .max(500),
});
export const oxygenAccountNameSchema = z.object({
  accountName: z.string().trim().min(1).max(150),
});

export const oxygenLegalNameHint =
  'Enter your exact legal name as registered on your BVN and NIN.';
export function oxygenBankNameUpdate(first = '', last = '', account = '') {
  const tokens = (text: string) =>
    text
      .normalize('NFKC')
      .trim()
      .split(/[\s,]+/)
      .filter(Boolean);
  const names = tokens(account).filter(
    (word) => !/^(mr|mrs|ms|miss|dr)\.?$/i.test(word)
  );
  if (names.length < 2) return null;
  const normalized = names.map((word) => word.toLowerCase());
  const remaining = [...normalized];
  const matches = [first, last].every(
    (value) =>
      value.trim() &&
      tokens(value).every((token) => {
        const index = remaining.indexOf(token.toLowerCase());
        if (index < 0) return false;
        remaining.splice(index, 1);
        return true;
      })
  );
  if (matches) return null;
  const surnameFirst =
    normalized[0] !== first.trim().toLowerCase() &&
    (normalized[0] === last.trim().toLowerCase() ||
      normalized[1] === first.trim().toLowerCase());
  return surnameFirst
    ? { first_name: names[1], last_name: names[0] }
    : { first_name: names[0], last_name: names[names.length - 1] };
}
