import { frozenRouteHashFinding } from './event-pipeline-boundary-hash';

// These exact verifier sources list protected RPC names and import specifiers
// as policy data. An edit must be reviewed before these receipts are updated;
// until then, even the verifier's own source gets the ordinary literal checks.
const reviewed = new Map([
  [
    'apps/web/tools/events/jumia-r3-quota-authority.ts',
    '155599a045cc5ec2b5c46664d3e0a3cfddf75ea7f538e4d0948561fe90548eb7',
  ],
  [
    'apps/web/tools/events/jumia-r3-claim-scope-authority.ts',
    'c3ab837e2206c7761c0cb212ffb9c6a9a55548c3f7161891962c516351cc0773',
  ],
]);

export function isReviewedJumiaScannerMetadata(path: string, source: string) {
  const digest = reviewed.get(path);
  return digest !== undefined && !frozenRouteHashFinding(path, source, digest);
}
