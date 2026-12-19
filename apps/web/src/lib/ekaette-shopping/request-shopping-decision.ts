import type { OgabasseyChatTurn } from '@/app/api/chat/classify-ogabassey-chat-turn';
import type { AgenticChatTenant } from '@/lib/agentic/agentic-chat-tenant';
import type { ShoppingState } from '@/schemas/ekaette-shopping-state';
import { admitPaidPhoneShopping } from './admit-paid-phone-shopping';
import { planShoppingTurn } from './plan-shopping-turn';
import { preparePhoneSearch } from './prepare-phone-search';
import { privateAdvice } from './private-interpretation';
import { shoppingProvider } from './shopping-provider';
export async function admitShoppingTurn(
  tenant: AgenticChatTenant,
  signal: AbortSignal,
  deadlineMs: number
) {
  return (
    !signal.aborted &&
    deadlineMs - Date.now() > 5000 &&
    (await admitPaidPhoneShopping(tenant.merchantId))
  );
}
export async function requestShoppingDecision(input: {
  prefetchPublicModels?: boolean;
  santaPhase?: 'coming' | 'wishes';
  tenant: AgenticChatTenant;
  messages: OgabasseyChatTurn[];
  allowInterpretation?: boolean;
  admissionMessages?: OgabasseyChatTurn[];
  prior?: ShoppingState;
  deadlineMs: number;
  signal: AbortSignal;
}) {
  const { tenant, messages, prior, deadlineMs, signal } = input;
  const admitted = await admitShoppingTurn(tenant, signal, deadlineMs);
  const latest = messages.at(-1);
  const search =
    input.prefetchPublicModels &&
    admitted &&
    !signal.aborted &&
    !prior &&
    latest?.role === 'user' &&
    messages.length === 1
      ? preparePhoneSearch(tenant, signal, latest.content)
      : undefined;
  if (admitted && !signal.aborted && input.allowInterpretation !== false) {
    const advice = await privateAdvice(
      tenant.merchantId,
      input.admissionMessages ?? messages,
      signal,
      prior
    );
    if (advice?.action === 'handoff' && !signal.aborted) {
      return {
        admitted,
        search: undefined,
        plan: {
          intent: 'handoff' as const,
          budget: null,
          priority: null,
          targets: [],
        },
      };
    }
    // Seasonal capabilities only affect generation. An explicit transfer
    // has the same ownership on every storefront, in every season.
    if (advice && !input.santaPhase) shoppingProvider.setAdvice(advice);
  }
  const plan =
    admitted && !signal.aborted
      ? await planShoppingTurn({
          currency: tenant.currencyCode,
          santaPhase: input.santaPhase,
          messages,
          admissionMessages: input.admissionMessages,
          prior,
          signal,
          timeoutMs: Math.min(
            6000,
            Math.max(0, deadlineMs - Date.now() - 4500)
          ),
        })
      : null;
  return {
    admitted,
    ...(search ? { search } : {}),
    plan: signal.aborted || Date.now() >= deadlineMs ? null : plan,
  };
}
