const quote = {
  items: [{ listing_id: 'listing-one', quantity: 1 }],
  destination: {
    address_line1: '10 Example Street',
    city: 'Ikeja',
    state: 'Lagos',
    country_code: 'NG',
  },
};

const creditOrder = {
  quote_id: '20000000-0000-4000-8000-000000000001',
  partner_order_id: 'example-order-42',
  settlement_method: 'ship_on_credit',
  square_payment_reference: 'example-capture-42',
  recipient: {
    name: 'Example Recipient',
    phone: '+2348000000000',
    email: 'recipient@example.invalid',
  },
};

type Example = {
  label: string;
  token: 'CATALOG_TOKEN' | 'QUOTE_TOKEN' | 'ORDER_TOKEN';
  path: string;
  body?: object;
  key: boolean;
  result: string;
  status: string;
};

export const examples = {
  catalog: {
    label: 'List products',
    path: '/catalog',
    token: 'CATALOG_TOKEN',
    key: false,
    status: '200 OK',
    result:
      'Save the listings and ETag. A conditional request can return 304 with no body.',
  },
  quotes: {
    label: 'Quote delivery',
    path: '/quotes',
    token: 'QUOTE_TOKEN',
    key: false,
    body: quote,
    status: '201 Created',
    result: 'Save quote_id and expires_at. Show the buyer total_minor in kobo.',
  },
  orders: {
    label: 'Submit a credit order',
    path: '/orders',
    token: 'ORDER_TOKEN',
    key: true,
    body: creditOrder,
    status: '200 OK',
    result:
      'Save order_id. The invoice starts unpaid. Credit approval is required.',
  },
  prepaid: {
    label: 'Submit a prepaid order',
    path: '/orders',
    token: 'ORDER_TOKEN',
    key: true,
    body: {
      quote_id: creditOrder.quote_id,
      partner_order_id: creditOrder.partner_order_id,
      recipient: creditOrder.recipient,
      payment: {
        source: 'example-provider',
        reference: 'capture-42',
        amount_minor: 171200,
        currency: 'NGN',
      },
    },
    status: '202 Accepted',
    result:
      'Poll the receipt until accepted. Use the exact quote total and approved provider.',
  },
  receipt: {
    label: 'Check a receipt',
    path: '/order-submissions?partner_order_id=example-order-42',
    token: 'ORDER_TOKEN',
    key: false,
    status: '200 OK',
    result: 'Read status. An accepted submission includes order_id.',
  },
  payments: {
    label: 'Request an installment',
    path: '/orders/20000000-0000-4000-8000-000000000002/installments',
    token: 'ORDER_TOKEN',
    key: true,
    body: { amount_minor: 4000000 },
    status: '202 Accepted',
    result:
      'Repeat the same key and amount while pending. Only pay an active account once.',
  },
  tracking: {
    label: 'Track an order',
    path: '/orders/20000000-0000-4000-8000-000000000002',
    token: 'ORDER_TOKEN',
    key: false,
    status: '200 OK',
    result:
      'Check payment_status and shipping_status. Tracking appears when a waybill is assigned.',
  },
} satisfies Record<string, Example>;

export type ExampleId = keyof typeof examples;
export const languages = ['cURL', 'JavaScript', 'Python'] as const;
export type Language = (typeof languages)[number];

export function buildRequest(entry: Example, language: Language) {
  const { token, path, body, key } = entry;
  const method = body ? 'POST' : 'GET';
  const payload = JSON.stringify(body, null, 2);
  const indent = (text: string) => text.replaceAll('\n', '\n  ');
  if (language === 'Python') {
    return [
      'import os',
      'import requests',
      '',
      'base = os.environ["BACI_BASE_URL"]',
      'headers = {',
      `  "Authorization": "Bearer " + os.environ["${token}"],`,
      ...(key ? ['  "Idempotency-Key": os.environ["IDEMPOTENCY_KEY"],'] : []),
      '}',
      '',
      `response = requests.${method.toLowerCase()}(`,
      `  base + "${path}",`,
      '  headers=headers,',
      ...(body ? [`  json=${indent(payload)},`] : []),
      '  timeout=30,',
      ')',
      'print(response.status_code, response.text)',
    ].join('\n');
  }
  if (language === 'JavaScript') {
    return [
      'const base = process.env.BACI_BASE_URL;',
      `const response = await fetch(base + "${path}", {`,
      `  method: "${method}",`,
      '  headers: {',
      `    Authorization: "Bearer " + process.env.${token},`,
      ...(body ? ['    "Content-Type": "application/json",'] : []),
      ...(key ? ['    "Idempotency-Key": process.env.IDEMPOTENCY_KEY,'] : []),
      '  },',
      ...(body ? [`  body: JSON.stringify(${indent(payload)}),`] : []),
      '});',
      'console.log(response.status, await response.text());',
    ].join('\n');
  }
  return [
    `curl -i -X ${method} "$BACI_BASE_URL${path}"`,
    `  -H "Authorization: Bearer $${token}"`,
    ...(key ? ['  -H "Idempotency-Key: $IDEMPOTENCY_KEY"'] : []),
    ...(body
      ? ['  -H "Content-Type: application/json"', `  --data '${payload}'`]
      : []),
  ].join(' \\\n');
}
