import ts from '@typescript/typescript6';

const root = 'apps/web/src/lib/jumia/';
const pass = `${root}web-order-native-oauth-pass.ts`;
const notification = `${root}web-order-native-oauth-notification.ts`;
const settlement = `${root}web-order-expo-settlement.ts`;
const nomination = `${root}web-stock-recovery-nomination.ts`;
const observation = `${root}web-operational-observation-store.ts`;
const shops = `${root}web-operational-shops-transport.ts`;
const lifecycle = `${root}web-stock-lifecycle.ts`;
const reconciliation = `${root}web-stock-authorized-reconciliation.ts`;
const read = `${root}web-stock-read-transport.ts`;
const issuance = `${root}web-stock-target-issuance-store.ts`;
const proof = `${root}web-stock-target-proof.ts`;

// Only the dormant server chains. These receipts do not admit the cron
// endpoint, future callers, or any new signing or environment authority.
const pins = new Map([
  [pass, '871d09fd27ebf285ef7b1e0a0fc12a18cd74255907b7744eaab4cc02281acb22'],
  [
    notification,
    '1f0b65d3db96860327131addd8383a13352289a42b33e688f9475149b429875a',
  ],
  [
    settlement,
    '5b96666bce0ac26a983d9f8449a2a86d1d42db4569aa78afa37b2eac6c25c224',
  ],
  [
    nomination,
    '60369f4a82469049985883dba456ccad673f7d3b7f4198f9819341c6a123cf7c',
  ],
  [
    observation,
    '22aae1a528fd69f12dcf73ff0f9e5d723b60bb94a10c583443c06cfaab7766db',
  ],
  [shops, 'f258aebc8bf5a158f61e5a09ac2de75c20885bc4ca8d3dbb8bf47aa118f964c5'],
  [
    lifecycle,
    '768241c8cffc3c76d37a8b9fb01661880a1cb9b51ad9082ddfc5d2309f12b7f6',
  ],
  [
    reconciliation,
    '17c390c99f15d38255cf8cf5fedd89b1e9bd5a5e60888995a9e67b0f88873144',
  ],
  [read, 'a06c8540b979eb62320ec42ed7d0e92840b50997438c66a142df6cca1fdb04f0'],
  [
    issuance,
    '9b7f74810239efd767dc887edb9cc49c5c8547c42b501c159a5b468273598dfb',
  ],
  [proof, 'ea374696494160522d5fc86cfdce2aa5343da956c54c8ae20027ed93ab3234ae'],
]);

// env.ts initializes configuration eagerly. Keep this one exact destructured
// import lazy until a current send claim exists. The full file is also pinned.
function hasLazyExpoGetter(file: ts.SourceFile): boolean {
  let matches = 0;
  function visit(node: ts.Node) {
    if (
      ts.isVariableStatement(node) &&
      node.getText(file) ===
        "const { getExpoAccessToken } = await import('@/env');"
    ) {
      matches++;
    }
    ts.forEachChild(node, visit);
  }
  visit(file);
  return matches === 1;
}

export const jumiaDormantWebReceipts = {
  pins,
  settlement,
  hasLazyExpoGetter,
  expoPrefix: [pass, notification, settlement],
  quotaPrefixes: [
    [nomination, observation, shops],
    [nomination, lifecycle, reconciliation, read],
    [issuance, proof],
  ],
} as const;
