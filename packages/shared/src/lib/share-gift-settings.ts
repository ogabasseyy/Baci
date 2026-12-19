import { z } from 'zod';

const option = z.object({ id: z.string(), name: z.string() });
const response = z.object({
  gift: option.nullable(),
  percent: z.number(),
  minimum: z.number(),
  options: z.array(option),
});
export type GiftForm = Omit<z.infer<typeof response>, 'percent' | 'minimum'> & {
  percent: string;
  minimum: string;
  search: string;
};
export type GiftAction = 'read' | 'save' | 'disable' | 'search';
type Request = (
  args: Record<string, string | number>
) => PromiseLike<{ data: unknown; error: unknown }>;

export async function updateGiftSettings(
  request: Request,
  productId: string,
  action: GiftAction,
  form?: GiftForm
): Promise<GiftForm> {
  const args: Record<string, string | number> = {
    p_product: productId,
    p_action: action === 'search' ? 'read' : action,
  };
  if (action === 'search') args.p_search = form?.search.trim() ?? '';
  if (action === 'save') {
    const decimal = /^\d+(?:\.\d{1,2})?$/;
    if (!form?.gift) throw new Error('Choose a free accessory first.');
    if (
      !decimal.test(form.percent) ||
      Number(form.percent) <= 0 ||
      Number(form.percent) > 100
    )
      throw new Error('Enter a commission between 0.01% and 100%.');
    if (
      !decimal.test(form.minimum) ||
      Number(form.minimum) <= 0 ||
      Number(form.minimum) > 999999999999.99
    )
      throw new Error(
        'Enter a positive minimum profit with up to two decimal places.'
      );
    args.p_gift = form.gift.id;
    args.p_percent = Number(form.percent);
    args.p_minimum = Number(form.minimum);
  }
  const result = await Promise.resolve()
    .then(() => request(args))
    .catch(() => null);
  const parsed = response.safeParse(result?.data);
  if (!parsed.success || result?.error)
    throw new Error(
      'Could not update Share & Earn. Check product permissions and accessory eligibility, then retry.'
    );
  const data = parsed.data;
  if (action === 'search' && form) return { ...form, options: data.options };
  return {
    ...data,
    percent: String(data.percent),
    minimum: String(data.minimum),
    search: '',
  };
}
