import type {
  ExecuteApprovalResponse,
  RejectApprovalResponse,
} from '@baci/shared/contracts';
import type { MerchantAgentAuthContext } from './auth-context';
import { reissueMerchantAgentProductCachePurge } from './cache-purge';
import { scheduleMerchantAgentOrderNotifications } from './order-status-notifications';
import { executeReminderApprovalDispatch } from './reminder-dispatch';
import { signMerchantAgentServerProof } from './server-proof';

export { createMerchantAgentApproval } from './approval-create';

interface DbApprovalRpcResult {
  outcome?: string;
  order_id?: string;
  status?: string;
  error_code?: string;
  receipt?: Record<string, unknown>;
  current_state?: Record<string, unknown>;
}

export async function executeMerchantAgentApproval(
  ctx: MerchantAgentAuthContext,
  input: { approvalId: string; idempotencyKey: string }
): Promise<{ status: number; body: ExecuteApprovalResponse }> {
  const serverProof = signMerchantAgentServerProof({
    action: 'execute_db_approval',
    merchantId: ctx.merchantId,
    userId: ctx.userId,
    payload: {
      approval_id: input.approvalId,
      idempotency_key: input.idempotencyKey,
      merchant_id: ctx.merchantId,
    },
  });

  const { data, error } = await ctx.supabase.rpc(
    'execute_merchant_agent_db_approval',
    {
      p_approval_id: input.approvalId,
      p_merchant_id: ctx.merchantId,
      p_idempotency_key: input.idempotencyKey,
      p_server_proof: serverProof,
    }
  );

  if (error) {
    const status = error.code === '42501' ? 403 : 400;
    return {
      status,
      body: {
        outcome: 'invalid_operation',
        errorCode: error.code || 'EXECUTION_FAILED',
        message: error.message,
      },
    };
  }

  const result = (data ?? {}) as DbApprovalRpcResult;

  if (result.outcome === 'requires_reminder_dispatch' && result.order_id) {
    return executeReminderApprovalDispatch(ctx, {
      approvalId: input.approvalId,
      orderId: result.order_id,
      idempotencyKey: input.idempotencyKey,
    });
  }

  if (result.outcome === 'executed' || result.outcome === 'replayed') {
    const receipt = result.receipt;
    // Reissue idempotent cache purges on BOTH executed and replayed product writes!
    if (
      receipt &&
      receipt.toolName === 'adjustProductStockOrPrice' &&
      typeof receipt.productId === 'string'
    ) {
      reissueMerchantAgentProductCachePurge({
        merchantId: ctx.merchantId,
        merchantSlug: ctx.merchantSlug,
        productId: receipt.productId,
        slug: typeof receipt.slug === 'string' ? receipt.slug : null,
        name:
          typeof receipt.productName === 'string'
            ? receipt.productName
            : 'Product',
      });
    }

    // Preserve customer push & protection-activation notifications on freshly
    // executed order status transitions (not on idempotent replays).
    if (result.outcome === 'executed' && receipt) {
      if (
        receipt.toolName === 'updateOrderStatus' &&
        typeof receipt.orderId === 'string' &&
        typeof receipt.newStatus === 'string'
      ) {
        scheduleMerchantAgentOrderNotifications(ctx, {
          orderId: receipt.orderId,
          orderNumber:
            typeof receipt.orderNumber === 'string'
              ? receipt.orderNumber
              : undefined,
          previousStatus:
            typeof receipt.previousStatus === 'string'
              ? receipt.previousStatus
              : undefined,
          newStatus: receipt.newStatus,
        });
      } else if (
        receipt.toolName === 'selfFulfillOrder' &&
        typeof receipt.orderId === 'string'
      ) {
        scheduleMerchantAgentOrderNotifications(ctx, {
          orderId: receipt.orderId,
          orderNumber:
            typeof receipt.orderNumber === 'string'
              ? receipt.orderNumber
              : undefined,
          newStatus: 'shipped',
        });
      }
    }

    return {
      status: 200,
      body: {
        outcome: result.outcome,
        receipt,
        ...(receipt &&
        receipt.toolName === 'sendPaymentReminder' &&
        typeof receipt.paymentLink === 'string'
          ? { paymentLink: receipt.paymentLink }
          : {}),
        ...(receipt &&
        receipt.toolName === 'sendPaymentReminder' &&
        typeof receipt.whatsappShareUrl === 'string'
          ? { whatsappShareUrl: receipt.whatsappShareUrl }
          : {}),
      },
    };
  }

  if (result.outcome === 'stale') {
    return {
      status: 409,
      body: {
        outcome: 'stale',
        errorCode: 'STALE_STATE',
        message:
          'This record changed after the proposal was created. Ask Baci to refresh and propose again.',
        currentState: result.current_state,
      },
    };
  }

  if (result.outcome === 'expired') {
    return {
      status: 410,
      body: {
        outcome: 'expired',
        errorCode: 'APPROVAL_EXPIRED',
        message: 'This approval has expired. Please request a fresh proposal.',
      },
    };
  }

  if (result.outcome === 'not_found') {
    return {
      status: 404,
      body: {
        outcome: 'not_found',
        errorCode: 'APPROVAL_NOT_FOUND',
        message: 'Approval not found.',
      },
    };
  }

  const status =
    result.outcome === 'already_finalized'
      ? 409
      : result.outcome === 'invalid_transition' ||
          result.outcome === 'invalid_operation'
        ? 422
        : 400;

  return {
    status,
    body: {
      outcome:
        (result.outcome as ExecuteApprovalResponse['outcome']) ??
        'invalid_operation',
      errorCode: result.error_code,
      message: result.error_code ?? 'Unable to execute approval.',
    },
  };
}

export async function rejectMerchantAgentApproval(
  ctx: MerchantAgentAuthContext,
  approvalId: string
): Promise<{ status: number; body: RejectApprovalResponse }> {
  const serverProof = signMerchantAgentServerProof({
    action: 'reject_approval',
    merchantId: ctx.merchantId,
    userId: ctx.userId,
    payload: {
      approval_id: approvalId,
      merchant_id: ctx.merchantId,
    },
  });

  const { data, error } = await ctx.supabase.rpc(
    'reject_merchant_agent_approval',
    {
      p_approval_id: approvalId,
      p_merchant_id: ctx.merchantId,
      p_server_proof: serverProof,
    }
  );

  if (error) {
    return {
      status: error.code === '42501' ? 403 : 400,
      body: { outcome: 'not_found' },
    };
  }

  const row = (data ?? {}) as { outcome?: string; status?: string };
  if (row.outcome === 'rejected') {
    return { status: 200, body: { outcome: 'rejected' } };
  }
  if (row.outcome === 'already_finalized') {
    return {
      status: 409,
      body: { outcome: 'already_finalized', status: row.status },
    };
  }
  return { status: 404, body: { outcome: 'not_found' } };
}
