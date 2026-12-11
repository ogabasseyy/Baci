import { CART_PROBE_STATE_HEADER } from './probe-protocol';

function appendHeaderToken(
  headers: Headers,
  headerName: string,
  token: string
): void {
  const existing = headers.get(headerName);
  if (!existing) {
    headers.set(headerName, token);
  } else if (
    !existing
      .split(',')
      .map((part) => part.trim().toLowerCase())
      .includes(token.toLowerCase())
  ) {
    headers.set(headerName, `${existing}, ${token}`);
  }
}

export function finalizeCartCorsResponse<T extends Response>(
  response: T,
  verifiedCrossOrigin: string | null
): T {
  appendHeaderToken(response.headers, 'Vary', 'Origin');
  if (verifiedCrossOrigin) {
    response.headers.set('Access-Control-Allow-Origin', verifiedCrossOrigin);
    if (response.headers.has(CART_PROBE_STATE_HEADER)) {
      appendHeaderToken(
        response.headers,
        'Access-Control-Expose-Headers',
        CART_PROBE_STATE_HEADER
      );
    }
    response.headers.delete('set-cookie');
  }
  return response;
}
