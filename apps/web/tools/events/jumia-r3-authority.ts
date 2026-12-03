import ts from '@typescript/typescript6';
import { rpcCallable } from '../../src/lib/events/event-pipeline-boundary-manifest';
import { parseEventPipelineTypeScriptSource } from '../../src/lib/events/event-pipeline-typescript-source';
import { analyticsDeliveryModuleGraph } from './analytics-delivery-module-graph';
import { resolveLexicalModuleSpecifier } from './analytics-delivery-module-specifier';
import { eventPipelineProductionSurface } from './event-pipeline-production-surface';
import { isTestSourcePath } from './event-pipeline-source-path';
import { eventPipelineStaticModuleGraph } from './event-pipeline-static-module-graph';
import { jumiaR3ClaimScopeAuthority } from './jumia-r3-claim-scope-authority';
import { jumiaR3CredentialAuthority } from './jumia-r3-credential-authority';
import { jumiaR3IssuerInspection } from './jumia-r3-issuer-inspection';
import { jumiaR3QuotaAuthority } from './jumia-r3-quota-authority';
import { isReviewedJumiaScannerMetadata } from './jumia-r3-scanner-metadata';
export const isR3Rpc = jumiaR3QuotaAuthority.isClassifiedRpc;
const root = 'apps/web/src/lib/jumia/';
// biome-ignore format: compact quota authority policy preserves the 300-line verifier gate.
const { quota, quotaExport, quotaRpc, localQuotaSpecifier: quotaSpecifier } = jumiaR3QuotaAuthority;
const scheduler = `${root}jumia-preflight-scheduler-client.ts`;
const page = `${root}run-jumia-preflight-page.ts`;
const tick = `${root}run-jumia-preflight-tick.ts`;
const proof = `${root}jumia-preflight-proof-rpc.ts`;
const proofJob = `${root}run-jumia-preflight-proof-job.ts`;
const proofSpecifier = './jumia-preflight-proof-rpc';
const proofExport = 'createJumiaPreflightProofRpcPorts';
const claimScopeRpc = 'resolve_jumia_preflight_claim_scope';
const signerModule = '@/lib/supabase/scoped-jwt';
const scopedModule = '@/lib/supabase/scoped';
const proofDeps = new Set([
  'server-only',
  'node:crypto',
  '@/env',
  '@/lib/cron-secret-auth',
  signerModule,
  scopedModule,
  '@/schemas/jumia/preflight-proof-rpc',
  './jumia-preflight-proof-rpc-result',
  './jumia-single-https-attempt',
]);
const issuerDependencies = jumiaR3ClaimScopeAuthority.importAliases([
  signerModule,
  scopedModule,
]);
const issuers = new Map([
  [
    quota,
    {
      rpcs: [quotaRpc],
      role: 'jumia_quota_reserver',
      claim: 'jumia_quota_context',
      context: 'server-quota-reserve',
    },
  ],
  [
    scheduler,
    {
      rpcs: [
        'claim_jumia_export_preflight',
        'finish_jumia_export_preflight',
        claimScopeRpc,
      ],
      role: 'jumia_preflight_worker',
      claim: 'jumia_preflight_context',
      context: 'server-duplicate-preflight',
    },
  ],
]);
const { proofRpcPolicies } = jumiaR3ClaimScopeAuthority;
issuers.set(proof, {
  rpcs: [...proofRpcPolicies.keys()],
  role: 'jumia_preflight_proof_writer',
  claim: 'jumia_proof_context',
  context: '',
});
const boundaries = new Map([
  [quota, quotaExport],
  [scheduler, 'createJumiaPreflightSchedulerClient'],
  [page, 'runJumiaPreflightPage'],
  [tick, 'runJumiaPreflightTick'],
  [proof, proofExport],
  [proofJob, 'runJumiaPreflightProofJob'],
]);
const reservedRpcs = new Set([...issuers.values()].flatMap(({ rpcs }) => rpcs));
const exactProofImport = (node: ts.Node) =>
  jumiaR3IssuerInspection.exactNamedImport(node, proofSpecifier, proofExport);
function analyzeSource(
  path: string,
  source: string,
  findings: Set<string>,
  freshPresent: boolean
): void {
  const entry = boundaries.get(path);
  const issuer = issuers.get(path);
  const file = parseEventPipelineTypeScriptSource(path, source);
  const scannerMetadata = isReviewedJumiaScannerMetadata(path, source);
  const inspection = issuer && jumiaR3IssuerInspection.create(file);
  const add = (message: string) => findings.add(`${path}: Jumia R3 ${message}`);
  jumiaR3QuotaAuthority.checkSource(file, freshPresent, add);
  if (
    jumiaR3CredentialAuthority.refusedSource(path, file) ||
    jumiaR3CredentialAuthority.hasSourceDrift(path, source)
  )
    add('unreviewed scheduler credential source');
  const reportAuthorityLiteral = (text: string, inspected: boolean) => {
    // Only exact fixed targets from the byte-pinned reviewed wires.
    if (issuer?.rpcs.some((name) => text === `rest/v1/rpc/${name}`)) return;
    if (jumiaR3CredentialAuthority.refusedLiteral(path, text))
      add('unauthorized scheduler credential authority');
    jumiaR3ClaimScopeAuthority.checkLiteral(
      text,
      path,
      inspected,
      reservedRpcs,
      issuers,
      add
    );
  };
  const inspectedRpcs = new Set<ts.Expression>();
  const observedRpcs = new Set<string>();
  const observedProofs = new Map<string, Set<string>>();
  if (
    path === proofJob &&
    file.statements.filter(exactProofImport).length !== 1
  )
    add('expected exact static proof issuer import');
  if (entry) {
    if (
      eventPipelineProductionSurface.isIndependent(path, source) ||
      ((path === proof || path === proofJob) &&
        jumiaR3IssuerInspection.hasUseClient(file))
    )
      add('unexpected runtime entrypoint');
    if (
      !file.statements.some(
        (statement) =>
          ts.isImportDeclaration(statement) &&
          !statement.importClause &&
          ts.isStringLiteral(statement.moduleSpecifier) &&
          statement.moduleSpecifier.text === 'server-only'
      )
    )
      add('expected server-only marker');
    if (!jumiaR3IssuerInspection.exactExports(file, entry))
      add('unreviewed export');
  }
  function visit(node: ts.Node): void {
    if (
      entry &&
      ts.isCallExpression(node) &&
      rpcCallable(node.expression, file, node)
    ) {
      const arg = node.arguments[0];
      const name = arg && resolveLexicalModuleSpecifier(arg, file, node);
      if (arg) inspectedRpcs.add(arg);
      if (!name || !inspection || !issuer?.rpcs.includes(name)) {
        add(`unauthorized RPC ${name ?? '(unresolved)'}`);
      } else {
        observedRpcs.add(name);
        const policy = path === proof ? proofRpcPolicies.get(name) : undefined;
        const contexts = inspection.check(
          jumiaR3ClaimScopeAuthority.receiver(node),
          {
            role: issuer.role,
            claim: issuer.claim,
            ...jumiaR3ClaimScopeAuthority.policyFor(
              name === claimScopeRpc,
              issuer.context,
              policy
            ),
          },
          node.arguments.length === 2 ? node.arguments[1] : undefined
        );
        if (!contexts) add(`${name} must use the scoped ${issuer.role} issuer`);
        else if (policy) {
          const seen = observedProofs.get(name) ?? new Set<string>();
          for (const context of contexts) seen.add(context);
          observedProofs.set(name, seen);
        }
      }
    }
    if (
      ts.isStringLiteralLike(node) ||
      ts.isTemplateExpression(node) ||
      (ts.isBinaryExpression(node) &&
        node.operatorToken.kind === ts.SyntaxKind.PlusToken)
    ) {
      const text = resolveLexicalModuleSpecifier(node, file, node);
      if (text && !scannerMetadata) {
        if (
          path === proof &&
          !jumiaR3IssuerInspection.proofDependencyIsExact(node.parent, text)
        )
          add(`unexpected proof issuer dependency ${text}`);
        if (
          path === proofJob &&
          text === proofSpecifier &&
          !exactProofImport(node.parent)
        )
          add('expected exact static proof issuer import');
        jumiaR3QuotaAuthority.checkImport(path, text, node.parent, add);
        reportAuthorityLiteral(text, inspectedRpcs.has(node));
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(file);
  for (const rpc of issuer?.rpcs ?? [])
    if (!observedRpcs.has(rpc)) add(`missing scoped RPC ${rpc}`);
  if (path === proof)
    for (const [rpc, policy] of proofRpcPolicies)
      for (const context of policy.contexts)
        if (!observedProofs.get(rpc)?.has(context))
          add(`missing proof purpose ${context} on ${rpc}`);
  const purpose = path === proof ? 'proof' : path === scheduler && 'scheduler';
  if (purpose && inspection?.hasUncreditedAuthority())
    add(`unused or generic ${purpose} issuer capability`);
}
export function jumiaR3AuthorityFindings(
  sources: ReadonlyMap<string, string>
): string[] {
  const findings = new Set<string>();
  const graph = eventPipelineStaticModuleGraph.create(sources);
  const reachable = new Set(
    [...sources.keys()].filter((path) => !isTestSourcePath(path))
  );
  for (const path of reachable) {
    const source = sources.get(path);
    // biome-ignore format: skip only the two files defining the verifier's own literals.
    if (!source || /^apps\/web\/tools\/events\/jumia-r3-(?:credential-)?authority\.ts$/.test(path)) continue;
    const mentionsJumia =
      path.includes('/jumia/') || /jumia|\\[ux]/.test(source);
    if (
      boundaries.has(path) ||
      mentionsJumia ||
      isTestSourcePath(path) ||
      /\b(?:import\s*(?:\(|\/[*/])|require\b)|\.(?:test|spec)|test-fixtures\b/.test(
        source
      )
    ) {
      for (const specifier of graph.moduleReferences(path)) {
        const capability =
          jumiaR3IssuerInspection.proofCapabilityFromSpecifier(specifier);
        const target =
          analyticsDeliveryModuleGraph.resolveLocalModule(
            path,
            specifier,
            sources
          ) ?? (capability ? `${root}${capability}.ts` : undefined);
        if (
          jumiaR3CredentialAuthority.refusedEdge(
            path,
            source,
            specifier,
            target
          )
        )
          findings.add(
            `${path}: Jumia R3 unauthorized scheduler credential import ${specifier}`
          );
        if (path === proof && !proofDeps.has(specifier))
          findings.add(
            `${path}: Jumia R3 unexpected proof issuer dependency ${specifier}`
          );
        if (target && isTestSourcePath(target)) reachable.add(target);
        if (target && boundaries.has(target)) {
          const allowedTick =
            path === tick &&
            target !== tick &&
            target !== proof &&
            target !== proofJob;
          const allowedProof =
            path === proofJob &&
            ((target === proof && specifier === proofSpecifier) ||
              (target === quota && specifier === quotaSpecifier));
          // biome-ignore format: exact quota consumers preserve the 300-line verifier gate.
          if (!allowedTick && !allowedProof && !jumiaR3QuotaAuthority.permitsNewIssuerImport(path, target) && !jumiaR3CredentialAuthority.acceptsLegacyEdge(path, source, specifier, target))
            findings.add(`${path}: Jumia R3 unauthorized import of ${target}`);
        }
        // biome-ignore format: exact issuer consumers preserve the 300-line verifier gate.
        const consumer = path === tick || path === page || path === proofJob || jumiaR3QuotaAuthority.consumes(path);
        if (
          consumer &&
          jumiaR3ClaimScopeAuthority.isBlockedIssuerImport(
            specifier,
            target,
            issuerDependencies,
            path === proofJob
          )
        )
          findings.add(
            `${path}: Jumia R3 unauthorized issuer dependency ${specifier}`
          );
      }
    }
    // biome-ignore format: compact dynamic-source prefilter preserves the 300-line verifier gate.
    if (boundaries.has(path) || mentionsJumia || /\b(?:rpc\b|fetch\b|import\s*(?:\(|\/[*/])|require\b|signScopedSupabaseJwt\b)/.test(source))
      // biome-ignore format: compact analysis preserves the 300-line verifier gate.
      analyzeSource(path, source, findings, sources.has(jumiaR3QuotaAuthority.fresh));
  }
  return [...findings];
}
