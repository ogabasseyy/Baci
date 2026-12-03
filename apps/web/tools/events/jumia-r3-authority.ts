import ts from '@typescript/typescript6';
import { rpcCallable } from '../../src/lib/events/event-pipeline-boundary-manifest';
import { parseEventPipelineTypeScriptSource } from '../../src/lib/events/event-pipeline-typescript-source';
import { analyticsDeliveryModuleGraph } from './analytics-delivery-module-graph';
import { resolveLexicalModuleSpecifier } from './analytics-delivery-module-specifier';
import { eventPipelineProductionSurface } from './event-pipeline-production-surface';
import { isTestSourcePath } from './event-pipeline-source-path';
import { eventPipelineStaticModuleGraph } from './event-pipeline-static-module-graph';
import { jumiaR3IssuerInspection } from './jumia-r3-issuer-inspection';

const root = 'apps/web/src/lib/jumia/';
const quota = `${root}jumia-quota-client.ts`;
const scheduler = `${root}jumia-preflight-scheduler-client.ts`;
const page = `${root}run-jumia-preflight-page.ts`;
const tick = `${root}run-jumia-preflight-tick.ts`;
const proof = `${root}jumia-preflight-proof-rpc.ts`;
const proofJob = `${root}run-jumia-preflight-proof-job.ts`;
const proofSpecifier = './jumia-preflight-proof-rpc';
const proofExport = 'createJumiaPreflightProofRpcPorts';
const quotaSpecifier = './jumia-quota-client';
const quotaExport = 'reserveJumiaRequestSlot';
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
  './jumia-preflight-observation-ticket',
]);
const issuerDependencies = new Set(
  [signerModule, scopedModule].flatMap((alias) => [
    alias,
    `apps/web/src/${alias.slice(2)}.ts`,
  ])
);
// Unregistered local code only; this grants no general RPC or signer authority.
const issuers = new Map([
  [
    quota,
    {
      rpcs: ['reserve_jumia_request_slot'],
      role: 'jumia_quota_reserver',
      claim: 'jumia_quota_context',
      context: 'server-quota-reserve',
    },
  ],
  [
    scheduler,
    {
      rpcs: ['claim_jumia_export_preflight', 'finish_jumia_export_preflight'],
      role: 'jumia_preflight_worker',
      claim: 'jumia_preflight_context',
      context: 'server-duplicate-preflight',
    },
  ],
]);
const proofRpcPolicies = new Map([
  [
    'read_jumia_preflight_proof_candidate',
    { contexts: ['read-anchored-candidate'] },
  ],
  [
    'begin_jumia_preflight_shops_observation',
    {
      contexts: ['begin-enrollment', 'begin-accepted-proof'],
      extraClaim: 'jumia_proof_target',
    },
  ],
  [
    'record_jumia_preflight_shops_observation',
    {
      contexts: ['observe-enrollment', 'observe-accepted-proof'],
    },
  ],
  [
    'stamp_jumia_preflight_proof',
    {
      contexts: ['stamp-receipt'],
      extraClaim: 'jumia_proof_batch',
    },
  ],
]);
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
  findings: Set<string>
): void {
  const entry = boundaries.get(path);
  const issuer = issuers.get(path);
  const file = parseEventPipelineTypeScriptSource(path, source);
  const inspection = issuer && jumiaR3IssuerInspection.create(file);
  const add = (message: string) => findings.add(`${path}: Jumia R3 ${message}`);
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
        const callee = node.expression;
        const receiver =
          ts.isPropertyAccessExpression(callee) ||
          ts.isElementAccessExpression(callee)
            ? callee.expression
            : undefined;
        const policy = path === proof ? proofRpcPolicies.get(name) : undefined;
        const contexts = inspection.check(receiver, {
          role: issuer.role,
          claim: issuer.claim,
          ...(policy
            ? { ...policy, audience: 'jumia-preflight-proof' }
            : { contexts: [issuer.context] }),
        });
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
      if (text) {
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
        if (
          path === proofJob &&
          text === quotaSpecifier &&
          !jumiaR3IssuerInspection.exactNamedImport(
            node.parent,
            quotaSpecifier,
            quotaExport
          )
        )
          add('expected exact static quota issuer import');
        if (reservedRpcs.has(text) && !inspectedRpcs.has(node))
          add(`unauthorized RPC ${text}`);
        for (const rpc of reservedRpcs) {
          if (text.includes(`/rpc/${rpc}`)) add(`unauthorized RPC ${rpc}`);
        }
        for (const [owner, { role }] of issuers) {
          if (text === role && path !== owner)
            add(`unauthorized issuer role ${role}`);
        }
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(file);
  for (const rpc of issuer?.rpcs ?? []) {
    if (!observedRpcs.has(rpc)) add(`missing scoped RPC ${rpc}`);
  }
  if (path === proof) {
    for (const [rpc, policy] of proofRpcPolicies)
      for (const context of policy.contexts)
        if (!observedProofs.get(rpc)?.has(context))
          add(`missing proof purpose ${context} on ${rpc}`);
    if (inspection?.hasUncreditedProofAuthority())
      add('unused or generic proof issuer capability');
  }
}

export function jumiaR3AuthorityFindings(
  sources: ReadonlyMap<string, string>
): string[] {
  const findings = new Set<string>();
  const graph = eventPipelineStaticModuleGraph.create(sources);
  // Follow additional test-named modules only when pulled into runtime code.
  const reachable = new Set(
    [...sources.keys()].filter((path) => !isTestSourcePath(path))
  );
  for (const path of reachable) {
    const source = sources.get(path);
    if (!source || path === 'apps/web/tools/events/jumia-r3-authority.ts')
      continue;
    const mentionsJumia = /jumia|\\[ux]/.test(source);
    if (
      boundaries.has(path) ||
      mentionsJumia ||
      isTestSourcePath(path) ||
      /\b(?:import\s*\(|require\b)|\.(?:test|spec)|test-fixtures\b/.test(source)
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
          if (!allowedTick && !allowedProof)
            findings.add(`${path}: Jumia R3 unauthorized import of ${target}`);
        }
        const consumer = path === tick || path === page || path === proofJob;
        if (
          consumer &&
          (issuerDependencies.has(target ?? specifier) ||
            (path === proofJob &&
              /(?:^|\/)supabase\/scoped(?:-jwt)?(?:\.[cm]?[jt]s)?$/.test(
                specifier
              )))
        )
          findings.add(
            `${path}: Jumia R3 unauthorized issuer dependency ${specifier}`
          );
      }
    }
    if (boundaries.has(path) || mentionsJumia || /\brpc\b/.test(source))
      analyzeSource(path, source, findings);
  }
  return [...findings];
}
