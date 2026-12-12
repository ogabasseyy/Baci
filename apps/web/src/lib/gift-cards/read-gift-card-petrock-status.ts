import type { createPetrockClient } from '../imei-providers/petrock/petrock-client';

export function readGiftCardPetrockStatus(
  provider: Pick<ReturnType<typeof createPetrockClient>, 'getOrder'>,
  providerOrderId: string
) {
  return provider.getOrder(providerOrderId, {
    requireTerminalOrderUuid: true,
    allowLegacyGiftCardRejection: true,
    allowLegacyPlayStationSuccess: true,
  });
}
