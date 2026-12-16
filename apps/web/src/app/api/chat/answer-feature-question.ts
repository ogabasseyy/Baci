import type { answerPhoneShopping } from './ogabassey-phone-shopping';
import type { PhoneShoppingResult } from './phone-shopping-result';
import { presentPhoneShoppingReply } from './present-phone-shopping-reply';
import { recommendPhoneOption } from './recommend-phone-option';

export async function answerFeatureQuestion(
  results: PhoneShoppingResult[],
  input: Parameters<typeof answerPhoneShopping>[0],
  money: Intl.NumberFormat
) {
  const plan = input.plannedIntent;
  const [first, second] = results;
  const goal = plan?.buyingGoal;
  const saved = plan?.previousPick;
  const index = saved
    ? results.findIndex(
        (r) =>
          r.products.length === 1 &&
          r.products[0].id === saved.productId &&
          r.facts?.offers?.some(
            (o) =>
              o.gb === saved.gb &&
              (!saved.condition || saved.condition === o.condition) &&
              o.price > 0 &&
              Number.isFinite(o.price)
          )
      )
    : -1;
  const previousPick =
    saved && index >= 0
      ? { index, gb: saved.gb, condition: saved.condition }
      : undefined;
  if (!plan?.topic)
    return {
      pick:
        goal &&
        recommendPhoneOption(results, goal, money, undefined, previousPick),
      featureChoice: null,
    };
  const ranked =
    plan.qualitative && first?.spec && second?.spec
      ? await input
          .recommend?.([first.spec, second.spec], {
            previousPick,
            mode: plan.outcome,
            question: plan.latest,
            currency: input.currency,
            goal,
            offers: results.map((result) => {
              const tiers = new Map<number, number>();
              for (const { price, gb } of result.facts?.offers ?? []) {
                if (price > 0 && gb > 0 && Number.isFinite(price))
                  tiers.set(
                    gb,
                    Math.min(price, tiers.get(gb) ?? Number.POSITIVE_INFINITY)
                  );
              }
              return Array.from(tiers, ([gb, price]) => ({ gb, price }))
                .sort((a, b) => a.price - b.price)
                .slice(0, 24);
            }),
          })
          .catch(() => null)
      : null;
  const assessment =
    typeof ranked === 'number'
      ? { preferred: ranked }
      : (ranked ?? { preferred: null });
  const featureChoice = assessment.preferred;
  if (plan.outcome === 'technical') {
    const reply = presentPhoneShoppingReply(
      results.map((r) => ({ ...r, line: r.productName ? '' : r.line })),
      [],
      plan.topic
    );
    if (assessment.explanation)
      reply.text = `${assessment.explanation}\n\n${reply.text}`;
    return { pick: reply, featureChoice };
  }
  if (!goal || results.length !== 2) return { pick: null, featureChoice };
  const pick = recommendPhoneOption(
    results,
    goal,
    money,
    assessment,
    previousPick
  );
  if (pick) {
    const citations = results.flatMap((r) =>
      r.spec ? [`${r.spec.productName}: ${r.spec.source}`] : []
    );
    if (citations.length) pick.text += `\n\n${citations.join('\n')}`;
  }
  return { pick, featureChoice };
}
