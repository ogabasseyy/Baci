export interface CachedQuizEventEdgeMeta {
  expectedRoomCount: number;
  maxEntrants: number | null;
  prizeApproved: boolean;
  edgeCheckInReady?: boolean;
}

export interface QuizEdgeGuardPolicy {
  phase: '1a' | 'production';
  productionApproved: boolean;
  appAttestationMode: 'off' | 'monitor' | 'enforce';
}

export function parseEventEdgeMeta(
  raw: unknown
): Record<string, CachedQuizEventEdgeMeta> | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const parsedMeta: Record<string, CachedQuizEventEdgeMeta> = {};
  for (const [id, rawMeta] of Object.entries(raw as Record<string, unknown>)) {
    if (!rawMeta || typeof rawMeta !== 'object' || Array.isArray(rawMeta))
      continue;
    const m = rawMeta as Record<string, unknown>;
    if (
      typeof m.expectedRoomCount !== 'number' ||
      !Number.isInteger(m.expectedRoomCount) ||
      m.expectedRoomCount < 1 ||
      m.expectedRoomCount > 256
    ) {
      continue;
    }
    const maxEntrants =
      typeof m.maxEntrants === 'number' &&
      Number.isInteger(m.maxEntrants) &&
      m.maxEntrants >= 1
        ? m.maxEntrants
        : null;
    parsedMeta[id] = {
      expectedRoomCount: m.expectedRoomCount,
      maxEntrants,
      prizeApproved: m.prizeApproved === true,
      edgeCheckInReady: m.edgeCheckInReady === true,
    };
  }
  return parsedMeta;
}

export function parseGuardPolicy(
  raw: unknown
): QuizEdgeGuardPolicy | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const gp = raw as Record<string, unknown>;
  if (
    (gp.phase === '1a' || gp.phase === 'production') &&
    typeof gp.productionApproved === 'boolean' &&
    (gp.appAttestationMode === 'off' ||
      gp.appAttestationMode === 'monitor' ||
      gp.appAttestationMode === 'enforce')
  ) {
    return {
      phase: gp.phase,
      productionApproved: gp.productionApproved,
      appAttestationMode: gp.appAttestationMode,
    };
  }
  return undefined;
}
