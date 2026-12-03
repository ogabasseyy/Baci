import { createBuilderMcpHttpHandler } from './http';

export function createBuilderPilotMcpHttpHandler(
  deps: Omit<
    Parameters<typeof createBuilderMcpHttpHandler>[0],
    'pilot' | 'trustedProxies'
  >
) {
  return createBuilderMcpHttpHandler({
    ...deps,
    pilot: true,
    trustedProxies: ['127.0.0.1', '::1'],
  });
}
