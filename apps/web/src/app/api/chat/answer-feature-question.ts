import { sameOptions } from '@/lib/ekaette-shopping/same-options';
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

  const goal = plan?.buyingGoal;
  const saved = plan?.previousPick;
  const original =
    saved?.prior.suggestion &&
    saved.prior.targets[saved.prior.suggestion.index];
  const index =
    saved && original
      ? results.findIndex(
          (r, i) =>
            sameOptions(original.colors, plan.state.targets[i]?.colors ?? []) &&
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
  if (saved && index < 0)
    return {
      pick: {
        events: [],
        unavailableConfiguration: true,
        text: `I couldn’t verify the original ${saved.gb} GB option I recommended. Would you like me to compare the alternatives available now?`,
      },
      featureChoice: null,
    };
  const previousPick =
    saved && index >= 0
      ? { index, gb: saved.gb, condition: saved.condition }
      : undefined;
  // The plan describes a preference, never a verified feature verdict.
  // Apply it once to current inventory. A cache hit must not change the
  // selected offer or turn an inference into a manufacturer claim.
  if (
    goal &&
    plan?.outcome === 'recommend' &&
    plan.modelPreference !== undefined &&
    (plan.modelPreference !== null || plan.practicalAdvice)
  ) {
    const pick = recommendPhoneOption(
      results,
      goal,
      money,
      { preferred: null, choice: plan.modelPreference },
      previousPick,
      plan.practicalAdvice,
      true
    );
    return { pick, featureChoice: null };
  }
  const evidence = results.map((r, i) => ({
    productName: r.spec?.productName ?? r.productName ?? plan?.targets[i] ?? '',
    topic: r.spec?.topic ?? plan?.topic ?? null,
    summary: r.spec?.summary ?? null,
  }));
  // A single summary can stand on its own. Two different summaries need
  // synthesis to answer the comparison, even with general planner advice.
  const readyTechnical =
    plan?.outcome === 'technical' &&
    plan.practicalAdvice &&
    results.length > 0 &&
    results.every((result) => result.spec) &&
    new Set(evidence.map((item) => item.summary)).size === 1;
  const ranked =
    !readyTechnical &&
    plan &&
    ((plan.outcome === 'technical' && plan.topic) ||
      (goal &&
        (results.length === 2 || (results.length === 1 && plan.topic))) ||
      (results.length === 2 && plan.qualitative))
      ? await input
          .recommend?.(evidence, {
            previousPick,
            mode: plan.outcome,
            question: plan.latest,
            need: plan.decisionNeed ?? plan.researchFocus,
            currency: input.currency,
            goal,
            offers: results.map((result) => {
              const tiers = new Map<
                number,
                { price: number; gb: number; condition?: string }
              >();
              for (const { price, gb, condition } of result.facts?.offers ??
                []) {
                if (
                  price > 0 &&
                  gb > 0 &&
                  Number.isFinite(price) &&
                  price < (tiers.get(gb)?.price ?? Number.POSITIVE_INFINITY)
                )
                  tiers.set(gb, { gb, price, condition });
              }
              return Array.from(tiers.values())
                .sort((a, b) => a.price - b.price)
                .slice(0, 24);
            }),
          })
          .catch(() => null)
      : null;
  if (!plan?.topic && !ranked)
    return {
      pick:
        goal &&
        recommendPhoneOption(
          results,
          goal,
          money,
          undefined,
          previousPick,
          plan?.practicalAdvice
        ),
      featureChoice: null,
    };
  if (!plan) return { pick: null, featureChoice: null };
  const assessment =
    typeof ranked === 'number'
      ? { preferred: ranked }
      : (ranked ?? { preferred: null });
  const complete = results.every((r) => r.spec);
  const featureChoice = complete ? assessment.preferred : null;
  const explanation = assessment.explanation;
  const citations = results.flatMap((r) =>
    r.spec ? [`${r.spec.productName}: ${r.spec.source}`] : []
  );
  if (
    plan.outcome === 'facts' &&
    plan.qualitative &&
    !complete &&
    (explanation || plan.practicalAdvice)
  ) {
    const reply = presentPhoneShoppingReply(results, [], plan.topic);
    reply.text = [explanation ?? plan.practicalAdvice, reply.text]
      .filter(Boolean)
      .join('\n\n');
    return { pick: reply, featureChoice };
  }
  if (plan.outcome === 'technical') {
    const reply = presentPhoneShoppingReply(
      results.map((r) => ({ ...r, line: r.productName ? '' : r.line })),
      [],
      plan.topic
    );
    if (!explanation && plan.practicalAdvice)
      reply.text = [plan.practicalAdvice, reply.text]
        .filter(Boolean)
        .join('\n\n');
    if (explanation) reply.text = [explanation, ...citations].join('\n\n');
    return { pick: reply, featureChoice };
  }
  if (!goal || !results.length) return { pick: null, featureChoice };
  const pick = recommendPhoneOption(
    results,
    goal,
    money,
    { ...assessment, preferred: featureChoice, explanation },
    previousPick,
    plan.practicalAdvice
  );
  if (pick && citations.length) pick.text += `\n\n${citations.join('\n')}`;
  return { pick, featureChoice };
}
