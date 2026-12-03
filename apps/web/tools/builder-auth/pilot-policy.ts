export type BuilderPilotTarget = {
  actorUserId: string;
  merchantId: string;
};

function matchesPair(first: BuilderPilotTarget, second: BuilderPilotTarget) {
  return (
    first.actorUserId === second.actorUserId &&
    first.merchantId === second.merchantId
  );
}

export const builderPilotScopes = ['storefront.read', 'storefront.write'];

export function matchesBuilderPilotTarget(
  row: {
    actorUserId: string;
    allowedMerchantIds: string[];
    allowCreateStore: boolean;
    scopes: string[];
  },
  pilot: BuilderPilotTarget
) {
  return (
    row.allowedMerchantIds.length === 1 &&
    matchesPair(
      { actorUserId: row.actorUserId, merchantId: row.allowedMerchantIds[0] },
      pilot
    ) &&
    !row.allowCreateStore &&
    row.scopes.includes('storefront.read') &&
    row.scopes.every((scope) => builderPilotScopes.includes(scope))
  );
}

export type ReadEnrolledPilotTarget = () => Promise<BuilderPilotTarget | null>;

export interface BuilderPilotAdmission {
  merchantId: string;
  ownerId: string;
  readEnrolledTarget?: ReadEnrolledPilotTarget;
}

export function createPilotTargetMatcher(pilot?: BuilderPilotAdmission) {
  return async (actorUserId: string, merchantId: string) => {
    if (!pilot) return true;
    if (actorUserId === pilot.ownerId) return merchantId === pilot.merchantId;
    const enrolled = await pilot.readEnrolledTarget?.();
    return Boolean(
      enrolled && matchesPair({ actorUserId, merchantId }, enrolled)
    );
  };
}

export async function matchesPilotConnection(
  row: Parameters<typeof matchesBuilderPilotTarget>[0],
  pilot: BuilderPilotTarget,
  readEnrolledTarget?: ReadEnrolledPilotTarget
) {
  if (matchesBuilderPilotTarget(row, pilot)) return true;
  if (!readEnrolledTarget || row.actorUserId === pilot.actorUserId)
    return false;
  const enrolled = await readEnrolledTarget();
  return enrolled !== null && matchesBuilderPilotTarget(row, enrolled);
}
