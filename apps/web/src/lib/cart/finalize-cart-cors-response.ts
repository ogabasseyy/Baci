function appendVaryOrigin(headers: Headers): void {
  const existing = headers.get('Vary');
  if (!existing) {
    headers.set('Vary', 'Origin');
  } else if (
    !existing
      .split(',')
      .map((part) => part.trim().toLowerCase())
      .includes('origin')
  ) {
    headers.set('Vary', `${existing}, Origin`);
  }
}

export function finalizeCartCorsResponse<T extends Response>(
  response: T,
  verifiedCrossOrigin: string | null
): T {
  appendVaryOrigin(response.headers);
  if (verifiedCrossOrigin) {
    response.headers.set('Access-Control-Allow-Origin', verifiedCrossOrigin);
    response.headers.delete('set-cookie');
  }
  return response;
}
