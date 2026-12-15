import type { CheckpointBInput } from './checkpoint-b-input';
import { fixtureCatalog } from './fixtures/qualification-fixtures';
export const workerInput = (): CheckpointBInput => ({
  engine: 'chromium' as const,
  width: 390,
  bundle: {
    javascript: 'export default null;',
    css: '',
    digest: 'a'.repeat(64),
  },
  manifest: {
    format: 'baci.experience/v2' as const,
    runtime: 'react-browser-sandbox/v1' as const,
    sdkVersion: 'commerce-bridge/v1' as const,
    entry: 'app.tsx',
    files: [{ path: 'app.tsx', content: 'export default null;' }],
    packages: [],
    routes: [{ path: '/', view: 'home' as const }],
    assets: [],
    capabilities: ['navigation'],
  },
  bootstrap: {
    catalog: fixtureCatalog,
    capabilities: ['navigation'],
    route: {
      epoch: 1,
      routeId: 'home',
      canonicalPath: '/',
      params: {},
      publicDataRevision: fixtureCatalog.revision,
    },
  },
});
