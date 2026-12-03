export type BuilderPilotTarget = {
  actorUserId: string;
  merchantId: string;
};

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
    row.actorUserId === pilot.actorUserId &&
    row.allowedMerchantIds.length === 1 &&
    row.allowedMerchantIds[0] === pilot.merchantId &&
    !row.allowCreateStore &&
    row.scopes.includes('storefront.read') &&
    row.scopes.every((scope) => builderPilotScopes.includes(scope))
  );
}
