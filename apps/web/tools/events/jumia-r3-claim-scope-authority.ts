import ts from '@typescript/typescript6';

type Lookups = Readonly<{
  constant: (node: ts.Expression) => ts.Expression | undefined;
  randomUUID: (node: ts.Expression) => boolean;
}>;

function matches(
  checker: ts.TypeChecker,
  wire: ts.Expression | undefined,
  fields: ReadonlyMap<string, ts.Expression>,
  lookups: Lookups
): boolean {
  const prop =
    wire &&
    ts.isObjectLiteralExpression(wire) &&
    wire.properties.length === 1 &&
    wire.properties[0];
  if (
    !prop ||
    !ts.isPropertyAssignment(prop) ||
    !ts.isIdentifier(prop.name) ||
    prop.name.text !== 'p_claim' ||
    !ts.isIdentifier(prop.initializer)
  )
    return false;
  const claim = checker.getSymbolAtLocation(prop.initializer);
  const projects = (field: string, name: string) => {
    const value = fields.get(field);
    return (
      claim &&
      value &&
      ts.isPropertyAccessExpression(value) &&
      !value.questionDotToken &&
      value.name.text === name &&
      checker.getSymbolAtLocation(value.expression) === claim
    );
  };
  const iat = fields.get('iat');
  const issuedAt =
    iat &&
    (ts.isShorthandPropertyAssignment(iat.parent)
      ? checker.getShorthandAssignmentValueSymbol(iat.parent)
      : checker.getSymbolAtLocation(iat));
  const exp = fields.get('exp');
  const lifetime =
    exp && ts.isBinaryExpression(exp) ? lookups.constant(exp.right) : undefined;
  const jti = fields.get('jti');
  return (
    Boolean(projects('jumia_preflight_environment', 'environment')) &&
    Boolean(projects('jumia_preflight_claim_token', 'claimToken')) &&
    !!iat &&
    ts.isIdentifier(iat) &&
    !!exp &&
    ts.isBinaryExpression(exp) &&
    ts.isIdentifier(exp.left) &&
    !!issuedAt &&
    issuedAt === checker.getSymbolAtLocation(exp.left) &&
    exp.operatorToken.kind === ts.SyntaxKind.PlusToken &&
    !!lifetime &&
    ts.isNumericLiteral(lifetime) &&
    lifetime.text === '15' &&
    !!jti &&
    ts.isCallExpression(jti) &&
    jti.arguments.length === 0 &&
    lookups.randomUUID(jti.expression)
  );
}

function hasExactFields(
  policy: { claim: string; claimScope?: true; extraClaim?: string },
  fields: ReadonlyMap<string, ts.Expression>
): boolean {
  const required = [
    'role',
    policy.claim,
    'aud',
    ...(policy.claimScope
      ? ['jumia_preflight_environment', 'jumia_preflight_claim_token']
      : ['jumia_proof_environment']),
    'iat',
    'exp',
    'jti',
    ...(policy.extraClaim ? [policy.extraClaim] : []),
  ];
  return (
    fields.size === required.length &&
    required.every((name) => fields.has(name))
  );
}

const claimScopePolicy = {
  audience: 'authenticated',
  contexts: ['resolve-claim-scope'],
  claimScope: true,
} as const;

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
    { contexts: ['observe-enrollment', 'observe-accepted-proof'] },
  ],
  [
    'stamp_jumia_preflight_proof',
    {
      contexts: ['stamp-receipt'],
      extraClaim: 'jumia_proof_batch',
    },
  ],
]);

function policyFor(
  scope: boolean,
  legacyContext: string,
  proof?: { contexts: string[]; extraClaim?: string }
) {
  if (proof) return { ...proof, audience: 'jumia-preflight-proof' };
  return scope ? claimScopePolicy : { contexts: [legacyContext] };
}

function receiver({ expression }: ts.CallExpression) {
  if (
    ts.isPropertyAccessExpression(expression) ||
    ts.isElementAccessExpression(expression)
  )
    return expression.expression;
  return undefined;
}

function checkLiteral(
  text: string,
  path: string,
  inspected: boolean,
  reservedRpcs: ReadonlySet<string>,
  issuers: Iterable<readonly [string, { role: string }]>,
  add: (message: string) => void
): void {
  if (reservedRpcs.has(text) && !inspected) add(`unauthorized RPC ${text}`);
  for (const rpc of reservedRpcs) {
    const rpcPath = `rpc/${rpc}`;
    if (text.startsWith(rpcPath) || text.includes(`/${rpcPath}`))
      add(`unauthorized RPC ${rpc}`);
  }
  for (const [owner, { role }] of issuers) {
    if (text === role && path !== owner)
      add(`unauthorized issuer role ${role}`);
  }
}

function isBlockedIssuerImport(
  specifier: string,
  target: string | undefined,
  dependencies: ReadonlySet<string>,
  checkRawSpecifier: boolean
): boolean {
  return (
    dependencies.has(target ?? specifier) ||
    (checkRawSpecifier &&
      /(?:^|\/)supabase\/scoped(?:-jwt)?(?:\.[cm]?[jt]s)?$/.test(specifier))
  );
}

const scopedModules = ['@/lib/supabase/scoped-jwt', '@/lib/supabase/scoped'];
const issuerDependencies = new Set(
  scopedModules.flatMap((alias) => [alias, `apps/web/src/${alias.slice(2)}.ts`])
);
const proofDependencies = new Set([
  'server-only',
  'node:crypto',
  '@/env',
  '@/lib/cron-secret-auth',
  ...scopedModules,
  '@/schemas/jumia/preflight-proof-rpc',
  './jumia-preflight-proof-rpc-result',
  './jumia-single-https-attempt',
]);

export const jumiaR3ClaimScopeAuthority = {
  checkLiteral,
  hasExactFields,
  isBlockedIssuerImport,
  issuerDependencies,
  matches,
  policyFor,
  proofDependencies,
  proofRpcPolicies,
  receiver,
};
