// Server-only configuration shared by the broker and signed onboarding page.
type DirectoryClient = {
  id: string;
  name: 'Antigravity';
  callbacks: string[];
};
export function directoryClients(
  env: Readonly<Record<string, string | undefined>> = process.env
): DirectoryClient[] {
  const clients: DirectoryClient[] = [];
  if (env.BACI_BUILDER_ANTIGRAVITY_ENABLED === 'true') {
    clients.push({
      id: 'baci-antigravity-builder-v1',
      name: 'Antigravity',
      callbacks: ['https://antigravity.google/oauth-callback'],
    });
  }
  return clients;
}
