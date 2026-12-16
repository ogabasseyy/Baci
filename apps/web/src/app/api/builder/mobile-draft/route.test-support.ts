import { vi } from 'vitest';

const f = vi.hoisted(() => ({
  runtime: vi.fn(),
  builder: vi.fn(),
  owner: vi.fn(),
  current: vi.fn(),
  save: vi.fn(),
  capture: vi.fn(),
}));
vi.mock('../builder-request-context', () => ({
  getBuilderRequestContext: f.builder,
}));
vi.mock('@/lib/supabase/mobile-auth', () => ({
  getAuthenticatedUser: () => ({ authMode: 'bearer', user: { id: 'staff' } }),
}));
vi.mock('@/lib/experience/authorization', () => ({
  requireExperienceOwner: f.owner,
  ownerRpcArgs: () => ({}),
}));
vi.mock('@/lib/experience/current-draft', () => ({ currentDraft: f.current }));
vi.mock('@/lib/experience/source-service', () => ({ patchSource: f.save }));
vi.mock('@/lib/experience/owner-runtime', () => ({
  getExperienceOwnerRuntime: f.runtime,
}));
vi.mock('@/lib/builder-ai/builder-ai-rate-limit', () => ({
  checkBuilderAiRateLimit: () => ({ allowed: true }),
}));
type ManifestModule = typeof import('@/schemas/experience-manifest');
vi.mock('@/schemas/experience-manifest', async (original) => ({
  ...(await original<ManifestModule>()),
  parseExperienceManifest: (value: unknown) => value,
}));
const merchantId = '3c69f500-457c-4bb9-817b-b25ada159f36';
const save = {
  action: 'save',
  version: 8,
  title: 'New',
  requestId: crypto.randomUUID(),
};

export { f, merchantId, save };
