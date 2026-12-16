import type { BuilderAiEditPlan, BuilderData } from '@baci/shared/contracts';
import { copilotProviders } from '@/lib/builder-ai/copilot-providers';
import { prepareBuilderAiEditPrompt } from '@/lib/builder-ai/prepare-builder-ai-edit-prompt';
import { runBuilderAiProviderChain } from '@/lib/builder-ai/run-builder-ai-provider-chain';
import { mobileHeadline } from '@/schemas/mobile-draft';

function suggestion(plan: BuilderAiEditPlan) {
  if (plan.status !== 'proposed' || plan.operations.length !== 1) return;
  const op = plan.operations[0];
  if (
    op.kind !== 'update_component' ||
    op.componentId !== 'hero' ||
    op.patch.componentType !== 'Hero'
  )
    return;
  return mobileHeadline.safeParse(op.patch.title).data;
}

// No legacy execution or source mutation. Only a suggested text value returns to the editor.
export async function rewriteMobileHeadline(
  title: string,
  instruction: string,
  signal: AbortSignal
) {
  const budget = process.env.BACI_COPILOT_MONTHLY_CENTS;
  if (
    !budget ||
    !/^\d+$/.test(budget) ||
    Number(budget) > 1000 ||
    Number(budget) < 1
  )
    throw Error('Copilot accounting unavailable');
  const currentConfig: BuilderData = {
    root: { title: 'Home' },
    content: [{ type: 'Hero', props: { id: 'hero', title } }],
  };
  const prepared = prepareBuilderAiEditPrompt({
    currentConfig,
    prompt: `Update only the existing Hero title. Return a short plain text headline. ${instruction}`,
  });
  if (!prepared.ok) return;
  const plan = await runBuilderAiProviderChain({
    currentConfig,
    prompt: prepared.prompt,
    deadlineAt: Date.now() + 25000,
    providerChain: copilotProviders().providers,
    signal: AbortSignal.any([signal, AbortSignal.timeout(24000)]),
    validateSemantics: (candidate) =>
      candidate.status === 'refused' || !!suggestion(candidate),
  });
  const result = suggestion(plan);
  if (!result || result === title) return;
  return {
    ...currentConfig,
    content: [{ type: 'Hero', props: { id: 'hero', title: result } }],
  };
}
