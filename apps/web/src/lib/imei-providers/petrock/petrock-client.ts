import 'server-only';

import {
  petrockAccountResponseSchema,
  petrockOrderResponseSchema,
  petrockProductsResponseSchema,
  petrockSubmitOrderResponseSchema,
} from './petrock.schemas';
import type {
  PetrockClientFailure,
  PetrockClientResult,
  PetrockOrderStatus,
  PetrockOrderSubmission,
} from './petrock.types';
import { parsePetrockPlayStationVoucher } from './playstation-voucher';

interface CreatePetrockClientOptions {
  baseUrl: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  token: string;
}

interface PetrockSubmittedOrder {
  orderUuid: string;
  referenceId?: string;
}

interface PetrockOrder {
  orderUuid: string;
  referenceId?: string;
  replay: string;
  legacyPlayStationSuccess?: true;
  status: PetrockOrderStatus;
}

interface PetrockAccount {
  balance: number;
  currency: string;
}

const DEFAULT_TIMEOUT_MS = 15_000;

function requestFailure(error: unknown): PetrockClientFailure {
  const isTimeout =
    error instanceof Error &&
    (error.name === 'AbortError' || error.name === 'TimeoutError');
  return {
    kind: isTimeout ? 'timeout' : 'network',
    message: isTimeout ? 'Petrock request timed out' : 'Petrock request failed',
    ok: false,
  };
}

export function createPetrockClient({
  baseUrl,
  fetchImpl = fetch,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  token,
}: CreatePetrockClientOptions) {
  const normalizedBaseUrl = baseUrl.replace(/\/+$/, '');

  async function request(
    path: string,
    init: RequestInit = {}
  ): Promise<PetrockClientResult<unknown>> {
    let response: Response;
    try {
      response = await fetchImpl(`${normalizedBaseUrl}${path}`, {
        ...init,
        cache: 'no-store',
        headers: {
          Accept: 'application/json',
          Authorization: `Bearer ${token}`,
          ...(init.body ? { 'Content-Type': 'application/json' } : {}),
          ...init.headers,
        },
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      return requestFailure(error);
    }

    let rawText: string;
    try {
      rawText = await response.text();
    } catch (error) {
      return requestFailure(error);
    }
    if (!response.ok) {
      return {
        kind: 'http',
        message: `Petrock returned HTTP ${response.status}`,
        ok: false,
        status: response.status,
      };
    }

    try {
      return { data: JSON.parse(rawText) as unknown, ok: true, rawText };
    } catch {
      return {
        kind: 'invalid_response',
        message: 'Petrock returned invalid JSON',
        ok: false,
        status: response.status,
      };
    }
  }

  async function submit(
    submission: Pick<
      PetrockOrderSubmission,
      'productId' | 'feedbackUrl' | 'referenceId'
    >,
    productFields: Record<string, string> = {},
    requireSingleReferenceEcho = false
  ): Promise<PetrockClientResult<PetrockSubmittedOrder>> {
    const result = await request('/order', {
      body: JSON.stringify([
        {
          fields: [
            {
              ...productFields,
              feedback_url: submission.feedbackUrl,
              reference_id: submission.referenceId,
              Quantity: 1,
            },
          ],
          ...(/^\d+$/.test(submission.productId)
            ? { product_id: Number(submission.productId) }
            : { product_uuid: submission.productId }),
        },
      ]),
      method: 'POST',
      redirect: 'error',
    });
    if (!result.ok) return result;

    const parsed = petrockSubmitOrderResponseSchema.safeParse(result.data);
    const groups = parsed.success ? parsed.data.data : undefined;
    const order = groups?.[0]?.[0];
    if (
      !order ||
      (requireSingleReferenceEcho &&
        (groups?.length !== 1 ||
          groups[0]?.length !== 1 ||
          order.reference_id !== submission.referenceId)) ||
      (order.reference_id !== undefined &&
        order.reference_id !== submission.referenceId)
    ) {
      return {
        kind: 'invalid_response',
        message: 'Petrock submit response did not identify the accepted order',
        ok: false,
      };
    }

    return {
      data: {
        orderUuid: order.order_uuid,
        referenceId: order.reference_id,
      },
      ok: true,
      rawText: result.rawText,
    };
  }

  return {
    async getAccount(): Promise<PetrockClientResult<PetrockAccount>> {
      const result = await request('/account');
      if (!result.ok) return result;
      const parsed = petrockAccountResponseSchema.safeParse(result.data);
      if (!parsed.success) {
        return {
          kind: 'invalid_response',
          message: 'Petrock account response did not match the expected schema',
          ok: false,
        };
      }
      return { data: parsed.data.data, ok: true, rawText: result.rawText };
    },

    async getOrder(
      orderUuid: string,
      {
        requireOrderUuid = false,
        requireTerminalOrderUuid = false,
        allowLegacyGiftCardRejection = false,
        allowLegacyPlayStationSuccess = false,
      } = {}
    ): Promise<PetrockClientResult<PetrockOrder>> {
      const result = await request(
        `/order?order_uuid=${encodeURIComponent(orderUuid)}`,
        { redirect: 'error' }
      );
      if (!result.ok) return result;

      const parsed = petrockOrderResponseSchema.safeParse(result.data);
      if (!parsed.success) {
        return {
          kind: 'invalid_response',
          message: 'Petrock order response did not match the expected schema',
          ok: false,
        };
      }
      const { data: order } = parsed.data;
      const terminal = order.status === 'success' || order.status === 'reject';
      const legacyRejection =
        allowLegacyGiftCardRejection &&
        order.status === 'reject' &&
        parsed.data.status === 'success' &&
        parsed.data.code === 200 &&
        order.quantity === 1;
      const legacyPlayStationSuccess =
        allowLegacyPlayStationSuccess &&
        (order.order_uuid === undefined || order.reference_id === undefined) &&
        order.status === 'success' &&
        parsed.data.status === 'success' &&
        parsed.data.code === 200 &&
        order.quantity === 1 &&
        typeof order.date_completed === 'string' &&
        /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(order.date_completed) &&
        Boolean(parsePetrockPlayStationVoucher(order.replay));
      if (
        ((requireOrderUuid || order.order_uuid !== undefined) &&
          order.order_uuid !== orderUuid) ||
        (terminal &&
          requireTerminalOrderUuid &&
          order.order_uuid === undefined &&
          !legacyRejection &&
          !legacyPlayStationSuccess)
      ) {
        return {
          kind: 'invalid_response',
          message: 'Petrock order response did not identify the expected order',
          ok: false,
        };
      }

      return {
        data: {
          orderUuid: order.order_uuid ?? orderUuid,
          referenceId: order.reference_id,
          replay: order.replay,
          ...(legacyPlayStationSuccess
            ? { legacyPlayStationSuccess: true }
            : {}),
          status: order.status,
        },
        ok: true,
        rawText: result.rawText,
      };
    },

    async getProducts(): Promise<
      PetrockClientResult<
        ReturnType<typeof petrockProductsResponseSchema.parse>
      >
    > {
      const result = await request('/products');
      if (!result.ok) return result;
      const parsed = petrockProductsResponseSchema.safeParse(result.data);
      if (!parsed.success) {
        return {
          kind: 'invalid_response',
          message:
            'Petrock products response did not match the expected schema',
          ok: false,
        };
      }
      return { data: parsed.data, ok: true, rawText: result.rawText };
    },

    submitOrder(submission: PetrockOrderSubmission) {
      return submit(submission, {
        [submission.orderFieldName]: submission.identifier,
      });
    },

    submitGiftCardOrder(
      submission: Pick<
        PetrockOrderSubmission,
        'productId' | 'feedbackUrl' | 'referenceId'
      >
    ) {
      return submit(submission, {}, true);
    },
  };
}
