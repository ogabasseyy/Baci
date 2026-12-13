export const URL = 'https://exp.host/--/api/v2/push/send';
export const held = { kind: 'held' };
const merchantId = '11111111-1111-4111-8111-111111111111';
export const tokenOne = 'ExpoPushToken[synthetic-registration-1]';
export const tokenTwo = 'ExponentPushToken[synthetic-registration-2]';
export const idOne = '55555555-5555-4555-8555-555555555555';
export const idTwo = '66666666-6666-4666-8666-666666666666';
export const one = { status: 'ok', id: 'opaque_ticket-1' };
export const two = { status: 'ok', id: 'opaque_ticket-2' };
export const bodyOne =
  '{"to":"ExpoPushToken[synthetic-registration-1]","title":"Jumia order","body":"Synthetic order","data":{"type":"jumia_order","jumia_order_number":"JD-123","amount":800,"currency":"NGN"},"sound":"default","channelId":"orders","priority":"high"}';
export const bodyTwo =
  '{"to":"ExponentPushToken[synthetic-registration-2]","title":"Jumia order","body":"Synthetic order","data":{"type":"jumia_order","jumia_order_number":"JD-123","amount":800,"currency":"NGN"},"sound":"default","channelId":"orders","priority":"high"}';

function recipient(registrationId: string, token: string) {
  return { merchantId, registrationId, token, appType: 'admin', active: true };
}

export function work() {
  return {
    claim: {
      environment: 'staging' as const,
      merchantId,
      shopId: 'shop-ng',
      marketplaceKey: 'retail',
      leaseId: '22222222-2222-4222-8222-222222222222',
      jumiaOrderId: 'remote-order',
      canonicalId: '33333333-3333-4333-8333-333333333333',
      attemptId: '44444444-4444-4444-8444-444444444444',
      expiresAt: Date.now() + 60_000,
    },
    recipients: [recipient(idOne, tokenOne), recipient(idTwo, tokenTwo)],
    message: {
      title: 'Jumia order',
      body: 'Synthetic order',
      orderNumber: 'JD-123',
      amount: 800,
      currency: 'NGN',
    },
  };
}

export function wire(body: BodyInit, init?: ResponseInit, url = URL) {
  const headers = new Headers(init?.headers);
  if (!headers.has('content-type'))
    headers.set('content-type', 'application/json; charset=utf-8');
  const response = new Response(body, { ...init, headers });
  Object.defineProperty(response, 'url', { value: url });
  return response;
}
