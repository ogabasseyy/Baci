export const antigravityClientId = 'baci-antigravity-builder-v1';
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
      id: antigravityClientId,
      name: 'Antigravity',
      callbacks: ['https://antigravity.google/oauth-callback'],
    });
  }
  return clients;
}
