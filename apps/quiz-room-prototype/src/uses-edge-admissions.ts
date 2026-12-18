import type { QuizEventConfig } from './contracts';

export function usesEdgeAdmissions(config: QuizEventConfig) {
  return (
    config.edgeAdmissionEnabled === true &&
    config.admissionSettlementVersion === 'v2_edge_manifest' &&
    config.mode === 'live'
  );
}
