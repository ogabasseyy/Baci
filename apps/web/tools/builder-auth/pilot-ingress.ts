import type { IncomingMessage } from 'node:http';

/** The production caller binds to IPv4 loopback behind the TLS terminator. */
export function acceptBuilderPilotIngress(
  request: IncomingMessage,
  authority: string
) {
  const target = request.url ?? '';
  if (
    request.socket.remoteAddress !== '127.0.0.1' ||
    request.headers.host !== authority ||
    !target.startsWith('/') ||
    target.startsWith('//') ||
    target.startsWith('/\\')
  )
    return false;

  for (const name of Object.keys(request.headers)) {
    if (name === 'forwarded' || name.startsWith('x-forwarded-'))
      delete request.headers[name];
  }
  request.headers['x-forwarded-host'] = authority;
  request.headers['x-forwarded-proto'] = 'https';
  return true;
}
