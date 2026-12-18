import {
  MYCOVER_BASE_URL,
  normalizeMyCoverDeviceMake,
} from './mycover-products';
import {
  type ComputeMyCoverPriceParams,
  type MyCoverComputePriceResponse,
  MyCoverError,
  type MyCoverInitiateResponse,
  type MyCoverPolicy,
  type MyCoverRenewalResponse,
  type MyCoverRequestStatusResponse,
  type MyCoverResponse,
  type PurchaseGadgetParams,
  type RenewMyCoverPolicyParams,
} from './mycover-types';

export type MyCoverRequester = <T>(
  endpoint: string,
  options?: RequestInit
) => Promise<T>;

export function withQuery(path: string, params: object): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') {
      search.set(key, String(value));
    }
  }
  const qs = search.toString();
  return qs ? `${path}?${qs}` : path;
}

export async function initiateMyCoverGadgetPurchase(
  request: MyCoverRequester,
  params: PurchaseGadgetParams,
  idempotencyKey?: string
): Promise<MyCoverInitiateResponse & Partial<MyCoverPolicy>> {
  // MyCover v2 throws a 500 PostgreSQL type error when `reference_id` is sent
  // in the JSON body; use the `x-idempotency-key` header instead and let
  // MyCover return its generated/mapped `reference_id` in the response.
  const {
    reference_id: _omittedReferenceId,
    device_type: rawDeviceType,
    device_make: rawDeviceMake,
    ...rest
  } = params;
  const normalizedMake = normalizeMyCoverDeviceMake(rawDeviceMake);
  const normalizedType = rawDeviceType === 'Others' ? 'Phone' : rawDeviceType;
  const payload = {
    ...rest,
    device_type: normalizedType,
    device_make: normalizedMake,
    bought_for_self: params.bought_for_self ?? true,
    ...(params.imei?.trim()
      ? { imei: params.imei.trim() }
      : { imei: undefined }),
  };
  const headers: Record<string, string> = {};
  if (idempotencyKey) {
    headers['x-idempotency-key'] = idempotencyKey;
  }

  const response = await request<
    MyCoverResponse<MyCoverInitiateResponse & Partial<MyCoverPolicy>>
  >('/products/buy/initiate', {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });
  return response.data;
}

export async function purchaseMyCoverGadgetInsurance(
  request: MyCoverRequester,
  getRequestStatus: (
    requestId: string
  ) => Promise<MyCoverRequestStatusResponse>,
  params: PurchaseGadgetParams,
  options: {
    idempotencyKey?: string;
    pollAttempts?: number;
    pollIntervalMs?: number;
  } = {}
): Promise<MyCoverPolicy> {
  const initiated = await initiateMyCoverGadgetPurchase(
    request,
    params,
    options.idempotencyKey
  );

  if (initiated.policy) {
    return initiated.policy;
  }

  if (
    typeof initiated.id === 'string' &&
    typeof initiated.policy_number === 'string'
  ) {
    return initiated as unknown as MyCoverPolicy;
  }

  if (initiated.status === 'failed') {
    throw new MyCoverError('MyCover purchase failed during initiation', 400, {
      initiated,
    });
  }

  const requestId = initiated.request_id || initiated.reference_id;
  if (!requestId) {
    throw new MyCoverError(
      'MyCover initiation did not return a request_id or policy',
      502,
      { initiated }
    );
  }

  const pollAttempts = options.pollAttempts ?? 5;
  const pollIntervalMs = options.pollIntervalMs ?? 1500;

  for (let attempt = 0; attempt < pollAttempts; attempt++) {
    if (attempt > 0 && pollIntervalMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, pollIntervalMs));
    }

    let statusResult: MyCoverRequestStatusResponse;
    try {
      statusResult = await getRequestStatus(requestId);
    } catch (error) {
      throw new MyCoverError(
        'MyCover policy issuance status check failed while processing',
        202,
        {
          requestId,
          referenceId: initiated.reference_id,
          pending: true,
          pollError:
            error instanceof Error ? error.message : 'Status check failed',
        }
      );
    }

    const resolvedPolicy =
      statusResult.policy ?? statusResult.data?.policy ?? undefined;

    if (statusResult.status === 'completed' && resolvedPolicy) {
      return resolvedPolicy;
    }

    if (statusResult.status === 'failed') {
      throw new MyCoverError(
        statusResult.failure_reason || 'MyCover policy issuance failed',
        400,
        { requestId, statusResult }
      );
    }
  }

  throw new MyCoverError('MyCover policy issuance is still processing', 202, {
    requestId,
    referenceId: initiated.reference_id,
    pending: true,
  });
}

export async function uploadMyCoverFile(
  secretKey: string,
  file: Blob,
  filename = 'upload'
): Promise<{ upload_id: string }> {
  const form = new FormData();
  form.append('file', file, filename);

  let response: Response;
  try {
    response = await fetch(`${MYCOVER_BASE_URL}/uploads/files`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${secretKey}` },
      body: form,
      signal: AbortSignal.timeout(30_000),
    });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : 'File upload failed';
    throw new MyCoverError(message, 0, { cause: error });
  }

  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    throw new MyCoverError(
      error.responseText || `File upload failed (${response.status})`,
      response.status,
      error
    );
  }

  const json = (await response.json()) as MyCoverResponse<{
    upload_id: string;
  }>;
  return json.data;
}

export async function computeMyCoverPrice(
  request: MyCoverRequester,
  params: ComputeMyCoverPriceParams
): Promise<MyCoverComputePriceResponse> {
  const response = await request<MyCoverResponse<MyCoverComputePriceResponse>>(
    '/products/compute-price',
    {
      method: 'POST',
      body: JSON.stringify(params),
    }
  );
  return response.data;
}

export async function renewMyCoverPolicy(
  request: MyCoverRequester,
  policyId: string,
  params: RenewMyCoverPolicyParams = {},
  idempotencyKey?: string
): Promise<MyCoverRenewalResponse & Partial<MyCoverPolicy>> {
  const headers: Record<string, string> = {};
  if (idempotencyKey) {
    headers['x-idempotency-key'] = idempotencyKey;
  }
  const response = await request<
    MyCoverResponse<MyCoverRenewalResponse & Partial<MyCoverPolicy>>
  >(`/products/renew/${encodeURIComponent(policyId)}`, {
    method: 'POST',
    headers,
    body: JSON.stringify(params),
  });
  return response.data;
}
