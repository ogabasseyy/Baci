import {
  agentNavigateTargetSchema,
  approvalProposalOutputSchema,
  dailyBriefingOutputSchema,
  failedCheckoutListOutputSchema,
  manualOrderDraftSchema,
  orderDetailOutputSchema,
  orderListOutputSchema,
  productDraftSchema,
  productListOutputSchema,
  resolveAgentNavigateHref,
} from '@baci/shared/contracts';
import { router } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { RADIUS, SPACING } from '@/constants/theme';
import { useTheme } from '@/hooks/useTheme';
import type { AttachedAgentPhoto } from '@/stores/agent-store';
import { AgentToolSkeletonCard } from './AgentToolSkeletonCard';
import { ActionConfirmCard } from './cards/ActionConfirmCard';
import { BriefingCard } from './cards/BriefingCard';
import { EditableDraftOrderCard } from './cards/EditableDraftOrderCard';
import { EditableDraftProductCard } from './cards/EditableDraftProductCard';
import { FailedCheckoutListCard } from './cards/FailedCheckoutListCard';
import { OrderListCard } from './cards/OrderListCard';
import { OrderSummaryCard } from './cards/OrderSummaryCard';
import { ProductListCard } from './cards/ProductListCard';

export interface ToolPartLike {
  type: string;
  toolCallId?: string;
  toolName?: string;
  state?: string;
  input?: unknown;
  output?: unknown;
  errorText?: string;
}

interface GenerativeBlockRendererProps {
  part: ToolPartLike;
  merchantId: string;
  attachedPhoto: AttachedAgentPhoto | null;
  onQuickPrompt: (prompt: string) => void;
  onDismissSheet: () => void;
}

function resolveToolName(part: ToolPartLike): string | null {
  if (part.type === 'dynamic-tool' && typeof part.toolName === 'string') {
    return part.toolName;
  }
  if (part.type.startsWith('tool-')) {
    return part.type.slice('tool-'.length);
  }
  return null;
}

export function GenerativeBlockRenderer({
  part,
  merchantId,
  attachedPhoto,
  onQuickPrompt,
  onDismissSheet,
}: GenerativeBlockRendererProps) {
  const { colors } = useTheme();
  const toolName = resolveToolName(part);
  if (!toolName) return null;

  if (part.state === 'input-streaming' || part.state === 'input-available') {
    return <AgentToolSkeletonCard input={part.input} toolName={toolName} />;
  }

  if (part.state === 'output-error') {
    return (
      <View
        style={[
          styles.errorCard,
          { backgroundColor: colors.errorLight, borderColor: colors.error },
        ]}
      >
        <Text style={[styles.errorText, { color: colors.error }]}>
          {part.errorText || `Action ${toolName} could not be completed.`}
        </Text>
      </View>
    );
  }

  if (part.state !== 'output-available') {
    return null;
  }

  if (toolName === 'getDailyBriefing') {
    const parsed = dailyBriefingOutputSchema.safeParse(part.output);
    if (parsed.success) {
      return <BriefingCard data={parsed.data} onQuickPrompt={onQuickPrompt} />;
    }
  }

  if (toolName === 'getFailedCheckouts') {
    const parsed = failedCheckoutListOutputSchema.safeParse(part.output);
    if (parsed.success) {
      return (
        <FailedCheckoutListCard
          data={parsed.data}
          onDismissSheet={onDismissSheet}
          onQuickPrompt={onQuickPrompt}
        />
      );
    }
  }

  if (toolName === 'listOrders') {
    const parsed = orderListOutputSchema.safeParse(part.output);
    if (parsed.success) {
      return (
        <OrderListCard
          data={parsed.data}
          onDismissSheet={onDismissSheet}
          onQuickPrompt={onQuickPrompt}
        />
      );
    }
  }

  if (toolName === 'getOrderDetails') {
    const parsed = orderDetailOutputSchema.safeParse(part.output);
    if (parsed.success) {
      return (
        <OrderSummaryCard
          data={parsed.data}
          onDismissSheet={onDismissSheet}
          onQuickPrompt={onQuickPrompt}
        />
      );
    }
  }

  if (toolName === 'searchProducts') {
    const parsed = productListOutputSchema.safeParse(part.output);
    if (parsed.success) {
      return (
        <ProductListCard
          data={parsed.data}
          onDismissSheet={onDismissSheet}
          onQuickPrompt={onQuickPrompt}
        />
      );
    }
  }

  if (
    toolName === 'proposeOrderStatusUpdate' ||
    toolName === 'proposeSelfFulfillOrder' ||
    toolName === 'proposePaymentReminder' ||
    toolName === 'proposeProductStockOrPriceAdjustment'
  ) {
    const parsed = approvalProposalOutputSchema.safeParse(part.output);
    if (parsed.success) {
      return (
        <ActionConfirmCard
          merchantId={merchantId}
          onRefreshProposal={onQuickPrompt}
          proposal={parsed.data}
        />
      );
    }
  }

  if (toolName === 'prepareManualOrderDraft') {
    const parsed = manualOrderDraftSchema.safeParse(part.output);
    if (parsed.success) {
      return (
        <EditableDraftOrderCard
          draft={parsed.data}
          draftKey={
            part.toolCallId ??
            `order:${parsed.data.customerName}:${parsed.data.items.length}`
          }
          merchantId={merchantId}
          onDismissSheet={onDismissSheet}
        />
      );
    }
  }

  if (toolName === 'prepareProductDraft') {
    const parsed = productDraftSchema.safeParse(part.output);
    if (parsed.success) {
      return (
        <EditableDraftProductCard
          attachedPhoto={attachedPhoto}
          draft={parsed.data}
          draftKey={
            part.toolCallId ??
            `product:${parsed.data.name}:${parsed.data.price}`
          }
          merchantId={merchantId}
          onDismissSheet={onDismissSheet}
        />
      );
    }
  }

  if (toolName === 'navigateToScreen') {
    const parsed = agentNavigateTargetSchema.safeParse(part.output);
    if (parsed.success) {
      const target = parsed.data;
      const href = resolveAgentNavigateHref(target);
      if (!href) return null;
      return (
        <Pressable
          accessibilityRole="button"
          onPress={() => {
            onDismissSheet();
            router.push(href as never);
          }}
          style={[styles.navBtn, { backgroundColor: colors.primaryLight }]}
        >
          <Text style={[styles.navText, { color: colors.primary }]}>
            {target.label} →
          </Text>
        </Pressable>
      );
    }
  }

  if (__DEV__) {
    console.warn('[GenerativeBlockRenderer] Unparsed tool output:', toolName);
  }

  return null;
}

const styles = StyleSheet.create({
  errorCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    padding: SPACING.sm,
  },
  errorText: { fontSize: 12, fontWeight: '600' },
  navBtn: {
    borderRadius: RADIUS.md,
    paddingHorizontal: SPACING.md,
    paddingVertical: 10,
    alignSelf: 'flex-start',
  },
  navText: { fontSize: 13, fontWeight: '700' },
});
