import { compileShoppingIntent } from '@/lib/ekaette-shopping/compile-shopping-intent';
import { answerPhoneShopping } from './ogabassey-phone-shopping';

export function ask(
  mode: 'recommend' | 'compare',
  winner:
    | 0
    | 1
    | null
    | import('@/schemas/ekaette-phone-ranking').PhoneAssessment,
  currency = 'NGN',
  available = true,
  firstTier = 128,
  explain = false,
  practicalAdvice?: string,
  single = false,
  technical = mode === 'compare',
  modelPreference?: 0 | 1 | null,
  summaries?: string[]
) {
  const models = single ? ['iPhone 13'] : ['iPhone 13', 'iPhone 12'];
  const prices = currency === 'NGN' ? [399000, 320000] : [310, 350];
  const plannedIntent = compileShoppingIntent(
    {
      intent: mode,
      modelPreference,
      practicalAdvice,
      technicalDiscussion: technical,
      targets: models.map((model) => ({
        model,
        storage: [],
        colors: [],
        conditions: [],
      })),
      priority: 'camera',
      budget: null,
      ...(firstTier === 128
        ? {
            buyingGoal: {
              use: 'photo_library' as const,
              preferredGB: 128,
              explain,
            },
          }
        : {}),
    },
    currency,
    explain
      ? {
          version: 1,
          targets: models.map((model) => ({
            model: model.toLowerCase(),
            storage: [],
            conditions: ['used'],
            colors: [],
          })),
          productIds: models.map(
            (_, i) => `395dcde4-95a2-482d-9842-a8c625c1428${i}`
          ),
          suggestion: { index: 0, gb: 128, condition: 'used' },
          budget: null,
        }
      : undefined
  );
  if (!plannedIntent) throw Error();
  return answerPhoneShopping({
    currency,
    plannedIntent,
    messages: [{ role: 'user', content: 'What about indoor motion?' }],
    search: (model) => {
      const i = model === 'iphone 13' ? 0 : 1;
      return Promise.resolve([
        {
          name: models[i],
          slug: `phone-${i}`,
          id: `395dcde4-95a2-482d-9842-a8c625c1428${i}`,
          brand: 'Apple',
          category: 'Phones',
          status: 'active',
          stock: 2,
          price: prices[i],
          manage_stock: true,
          has_variants: true,
          description: null,
          image_url: null,
        },
      ]);
    },
    inspect: (slug) => {
      const i = slug === 'phone-0' ? 0 : 1;
      return Promise.resolve({
        name: models[i],
        slug,
        currency,
        price: prices[i],
        availability: 'in_stock',
        variants: [
          {
            id: `e5610dc3-2768-43a9-bcee-64c81632117${i}`,
            attributes: { storage: i === 0 ? `${firstTier} GB` : '128 GB' },
            condition: 'used',
            price: prices[i],
            availability: 'in_stock',
          },
        ],
      });
    },
    research: (product, topic) =>
      Promise.resolve(
        available
          ? {
              productName: product.name,
              topic,
              source: `https://support.apple.com/${product.slug}`,
              summary:
                summaries?.[models.indexOf(product.name)] ??
                'Optical stabilisation.',
            }
          : null
      ),
    recommend: () => Promise.resolve(winner),
  });
}
