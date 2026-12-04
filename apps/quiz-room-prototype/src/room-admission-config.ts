import { type QuizEventConfig, QuizRoomError } from './contracts';

export function usesEdgeAdmissions(config: QuizEventConfig) {
  return (
    config.edgeAdmissionEnabled === true &&
    config.admissionSettlementVersion === 'v2_edge_manifest' &&
    config.mode === 'live'
  );
}

export function getRoomAdmissionConfig(cfg: QuizEventConfig, roomId: string) {
  if (
    !usesEdgeAdmissions(cfg) ||
    !cfg.expectedRoomIds?.includes(roomId) ||
    cfg.deviceCap !== 1 ||
    cfg.maxEntrants == null ||
    cfg.maxEntrants <= 0
  )
    throw new QuizRoomError(
      'QUIZ_EDGE_ADMISSION_DISABLED',
      'Room unavailable for edge admissions',
      503
    );
  const {
    eventId,
    merchantId,
    mode,
    rulesVersion,
    startsAtMs,
    endsAtMs,
    maxAttempts,
    status,
    maxEntrants,
    deviceCap,
  } = cfg;
  return {
    eventId,
    merchantId,
    mode,
    rulesVersion,
    startsAtMs,
    endsAtMs,
    maxAttempts,
    status,
    maxEntrants,
    deviceCap,
  };
}
