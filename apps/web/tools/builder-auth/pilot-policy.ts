export type BuilderPilotTarget = {
  actorUserId: string;
  merchantId: string;
};

export const museBuilderClient = {
  id: 'baci-muse-builder-v1',
  callbacks: [
    'https://platform.muse.ai/oauth/credential-test/callback',
    'https://muse.ai/api/hatch/oauth/callback',
    'https://agent.meta.ai/api/hatch/oauth/callback',
  ],
} as const;

export const localCodexId = 'baci-codex-local-v1';
export const localCodexCallback = 'http://127.0.0.1:31589/callback';

export const builderPilotScopes = ['storefront.read', 'storefront.write'];

export type ReadEnrolledPilotTarget = (
  actorUserId?: string
) => Promise<BuilderPilotTarget | null>;

export interface BuilderPilotAdmission {
  merchantId: string;
  ownerId: string;
  readEnrolledTarget?: ReadEnrolledPilotTarget;
}
