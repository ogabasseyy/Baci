import { frozenRouteHashFinding } from './event-pipeline-boundary-hash';

// These exact verifier sources list protected RPC names and import specifiers
// as policy data. An edit must be reviewed before these receipts are updated;
// until then, even the verifier's own source gets the ordinary literal checks.
const reviewed = new Map([
  [
    'apps/web/tools/events/jumia-r3-quota-authority.ts',
    '8f5e417591ee510ded65c474d7a9ed7046afa465169ac0062c7144328f7b37e1',
  ],
  [
    'apps/web/tools/events/jumia-r3-claim-scope-authority.ts',
    '819a664a08e418c530e974f840ca2eaa3c9272d43e88e6c68b52d1f5eea2b84c',
  ],
  [
    'apps/web/tools/events/jumia-r3-web-binder-edges.ts',
    '7af92cf5d86713b59b345304549b81d47144815838798b9286b23dffc6436902',
  ],
]);

export function isReviewedJumiaScannerMetadata(path: string, source: string) {
  const digest = reviewed.get(path);
  return digest !== undefined && !frozenRouteHashFinding(path, source, digest);
}
