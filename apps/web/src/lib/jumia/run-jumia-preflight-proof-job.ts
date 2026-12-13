import 'server-only';
import { runJumiaPreflightProofObservation } from './jumia-preflight-proof-observation';
import { createJumiaPreflightProofRpcPorts } from './jumia-preflight-proof-rpc';
import { reserveJumiaRequestSlot } from './jumia-quota-client';

type Coordinator = typeof runJumiaPreflightProofObservation;
type CoordinatorPorts = Parameters<Coordinator>[1];
type Input = Parameters<Coordinator>[0] & Readonly<{ headers: Headers }>;
type Selection =
  | Readonly<{ kind: 'enrollment'; integrationId: string }>
  | Readonly<{ kind: 'accepted-proof' }>;
type LocalDependencies = Readonly<{
  isEnabled: CoordinatorPorts['isEnabled'];
  selectMode: (
    ...args: Parameters<CoordinatorPorts['chooseTarget']>
  ) => Promise<Selection | null>;
  prepareObservation: CoordinatorPorts['prepareObservation'];
}>;

/** Dormant composition. A future trusted scheduler must explicitly supply all dependencies. */
export function runJumiaPreflightProofJob(
  input: Input,
  local?: LocalDependencies
): ReturnType<Coordinator> {
  let proof: ReturnType<typeof createJumiaPreflightProofRpcPorts> = null;
  return runJumiaPreflightProofObservation(input, {
    isEnabled: () =>
      typeof local?.isEnabled === 'function' &&
      local.isEnabled() === true &&
      typeof local.selectMode === 'function' &&
      typeof local.prepareObservation === 'function',
    authenticateScheduler: () => {
      proof = createJumiaPreflightProofRpcPorts(input.headers);
      return Promise.resolve(proof !== null);
    },
    chooseTarget: async (environment, budget) => {
      if (!local || !proof) return null;
      const selection = await local.selectMode(environment, budget);
      if (!budget.isCurrent()) return null;
      if (selection?.kind === 'enrollment') {
        return { kind: 'enrollment', integrationId: selection.integrationId };
      }
      if (selection?.kind !== 'accepted-proof') return null;
      const candidate = await proof.readAnchoredCandidate(environment, budget);
      return candidate?.environment === environment
        ? { kind: 'accepted-proof', batchId: candidate.batchId }
        : null;
    },
    beginObservation: async (environment, target, budget) =>
      proof?.beginObservation(environment, target, budget),
    prepareObservation: async (ticket, budget) =>
      local?.prepareObservation(ticket, budget) ?? null,
    reserveObservation: reserveJumiaRequestSlot,
    recordObservation: async (ticket, budget) =>
      proof?.recordObservation(ticket, budget),
    stampReceipt: async (receipt, budget) =>
      proof?.stampReceipt(receipt, budget),
  });
}
