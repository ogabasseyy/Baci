export type CartRequestOriginClassification =
  | { kind: 'none' }
  | { kind: 'same-origin' }
  | { kind: 'invalid' }
  | {
      hostname: string;
      kind: 'cross-origin';
      origin: string;
      port: string;
      protocol: string;
    };

function requestHostWithPort(request: Request): string {
  const header = request.headers.get('host')?.trim().toLowerCase();
  if (header) return header;
  try {
    return new URL(request.url).host.toLowerCase();
  } catch {
    return '';
  }
}

export function classifyCartRequestOrigin(
  request: Request
): CartRequestOriginClassification {
  const rawOrigin = request.headers.get('origin');
  if (rawOrigin === null) {
    return { kind: 'none' };
  }
  const trimmed = rawOrigin.trim();
  if (!trimmed || trimmed.toLowerCase() === 'null') {
    return { kind: 'invalid' };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { kind: 'invalid' };
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { kind: 'invalid' };
  }
  const originHostWithPort = parsed.host.toLowerCase();
  const reqHostWithPort = requestHostWithPort(request);
  if (reqHostWithPort && originHostWithPort === reqHostWithPort) {
    let requestProtocol: string | null = null;
    try {
      requestProtocol = new URL(request.url).protocol;
    } catch {
      requestProtocol = null;
    }
    if (!requestProtocol || parsed.protocol === requestProtocol) {
      return { kind: 'same-origin' };
    }
  }
  return {
    hostname: parsed.hostname.replace(/\.+$/, '').toLowerCase(),
    kind: 'cross-origin',
    origin: `${parsed.protocol}//${originHostWithPort}`,
    port: parsed.port,
    protocol: parsed.protocol,
  };
}
