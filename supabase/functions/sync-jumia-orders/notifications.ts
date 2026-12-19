const EXPO = 'https://exp.host/--/api/v2/push/';
export interface CachedOrder {
  jumia_order_number: string;
  customer_name: string;
  total_amount: number;
  currency: string;
}
export function formatJumiaAmount(amount: number, currency: string): string {
  return new Intl.NumberFormat('en-NG', {
    style: 'currency',
    currency: currency || 'NGN',
    minimumFractionDigits: 0,
  }).format(amount);
}
function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}
function hold(): never {
  throw new Error('Expo outcome unknown');
}
async function request(
  endpoint: 'send' | 'getReceipts',
  body: unknown
): Promise<unknown> {
  const response = await fetch(EXPO + endpoint, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(15000),
    redirect: 'error',
    body: JSON.stringify(body),
  });
  if (
    response.status !== 200 ||
    response.redirected ||
    response.headers.has('content-range') ||
    response.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !==
      'application/json'
  )
    return hold();
  const envelope: unknown = await response.json();
  if (
    !record(envelope) ||
    Object.keys(envelope).some((k) => k !== 'data' && k !== 'errors') ||
    ('errors' in envelope &&
      (!Array.isArray(envelope.errors) || envelope.errors.length))
  )
    return hold();
  return envelope.data;
}
function rejected(value: Record<string, unknown>) {
  return (
    value.status === 'error' &&
    !('id' in value) &&
    record(value.details) &&
    typeof value.details.error === 'string' &&
    [
      'DeviceNotRegistered',
      'MessageRateExceeded',
      'MessageTooBig',
      'InvalidCredentials',
      'MismatchSenderId',
    ].includes(value.details.error) &&
    Object.keys(value.details).every(
      (key) => key === 'error' || key === 'expoPushToken'
    ) &&
    Object.keys(value).every((key) =>
      ['status', 'message', 'details'].includes(key)
    )
  );
}
// Only a complete vector of explicit rejections ([]) authorizes another send.
export async function sendJumiaPushNotification(
  tokens: string[],
  order: CachedOrder
): Promise<string[]> {
  if (!tokens.length || tokens.length > 100) return hold();
  const body =
    'Order #' +
    order.jumia_order_number +
    ' from ' +
    order.customer_name +
    ' - ' +
    formatJumiaAmount(order.total_amount, order.currency);
  const result = await request(
    'send',
    tokens.map((to) => ({
      to,
      title: '🟠 Jumia Order',
      body,
      data: {
        type: 'jumia_order',
        jumia_order_number: order.jumia_order_number,
        amount: order.total_amount,
        currency: order.currency,
      },
      sound: 'default',
      channelId: 'orders',
      priority: 'high',
    }))
  );
  if (!Array.isArray(result) || result.length !== tokens.length) return hold();
  const ids = new Set<string>();
  for (const ticket of result) {
    if (!record(ticket)) return hold();
    if (rejected(ticket)) continue;
    const id = ticket.id;
    if (
      ticket.status !== 'ok' ||
      Object.keys(ticket).length !== 2 ||
      typeof id !== 'string' ||
      !id ||
      id.length > 128 ||
      /[^A-Za-z0-9._~:+/=-]/.test(id) ||
      ids.has(id) ||
      tokens.some((t) => id.includes(t))
    )
      return hold();
    ids.add(id);
  }
  return [...ids];
}
// Expo acceptance alone isn't provider handoff. Require every ticket to
// resolve and at least one affirmative receipt for this order.
export async function readJumiaReceipts(ids: string[]): Promise<boolean> {
  if (!ids.length || ids.length > 100) return hold();
  const data = await request('getReceipts', { ids });
  if (!record(data) || Object.keys(data).length !== ids.length) return hold();
  let accepted = false;
  for (const id of ids) {
    const receipt = data[id];
    if (!Object.hasOwn(data, id) || !record(receipt)) return hold();
    if (rejected(receipt)) continue;
    if (
      receipt.status !== 'ok' ||
      Object.keys(receipt).some(
        (k) => !['status', 'details', '__debug'].includes(k)
      ) ||
      ('details' in receipt &&
        (!record(receipt.details) ||
          ['error', 'status', 'errors'].some((k) =>
            Object.hasOwn(receipt.details as object, k)
          )))
    )
      return hold();
    accepted = true;
  }
  return accepted;
}
