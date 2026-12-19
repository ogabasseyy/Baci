export function makeRequest(body: unknown): Request {
  return new Request('http://localhost:3000/api/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

export function makeAbortedRequest(body: unknown): Request {
  const controller = new AbortController();
  const request = new Request('http://localhost:3000/api/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: controller.signal,
  });
  controller.abort();
  return request;
}

export function makeInvalidJsonRequest(): Request {
  return new Request('http://localhost:3000/api/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{invalid json',
  });
}

const id = 'eeeeeeee-3333-4333-8333-333333333333';
export const row = {
  id,
  name: 'Sky Linen Dress',
  has_variants: false,
  manage_stock: true,
  price: 38000,
  slug: 'sky-linen-dress',
  image_url: null,
  brand: 'Sky',
  category: 'Dresses',
  description: null,
  stock: 4,
  status: 'active',
};
