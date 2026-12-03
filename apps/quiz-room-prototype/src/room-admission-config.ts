import { type QuizEventConfig, QuizRoomError } from './contracts';

export function usesEdgeAdmissions(config: QuizEventConfig) {
  return (
    config.admissionSettlementVersion === 'v2_edge_manifest' &&
    config.mode === 'live'
  );
}

export function getRoomAdmissionConfig(cfg: QuizEventConfig, roomId: string) {
  if (
    cfg.admissionSettlementVersion !== 'v2_edge_manifest' ||
    !cfg.expectedRoomIds?.includes(roomId) ||
    cfg.deviceCap !== 1 ||
    cfg.maxEntrants === undefined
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
