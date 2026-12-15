import { priceGiglQuote } from '../gigl-platform-pricing';
import type { QuoteRequest, ShippingQuote } from '../types';
import type { GiglApiClient } from './gigl.auth';
import {
  buildGiglProviderRateId,
  GIGL_DEFAULT_SPECIAL_PACKAGE_ID,
  GIGL_QUOTE_TIMEOUT_MS,
  GiglDeliveryType,
  type GiglQuoteIo,
  type GiglToken,
  getVehicleTypeForWeight,
  isGiglAbortError,
  PickupOptions,
  ShipmentType,
} from './gigl.constants';
import type { GiglStation } from './gigl.schemas';
import { giglSchemas } from './gigl.schemas';

const RETRYABLE_GIGL_QUOTE_STATUSES = new Set([502, 503, 504]);
const GIGL_QUOTE_MAX_ATTEMPTS = 2;
const GIGL_QUOTE_RETRY_DELAY_MS = 100;

async function discardRetryableResponseBody(response: Response): Promise<void> {
  if (response.bodyUsed) return;
  if (response.body && typeof response.body.cancel === 'function') {
    await response.body.cancel().catch(() => undefined);
    return;
  }
  if (typeof response.text === 'function') {
    await response.text().catch(() => undefined);
  }
}

async function waitForQuoteRetryDelay(
  delayMs: number,
  signal: AbortSignal
): Promise<void> {
  if (signal.aborted) {
    throw signal.reason ?? new DOMException('Aborted', 'AbortError');
  }
  await new Promise<void>((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal.reason ?? new DOMException('Aborted', 'AbortError'));
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, delayMs);
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

async function fetchGiglQuoteWithRetry(
  io: GiglQuoteIo,
  signal: AbortSignal,
  maxAttempts: number,
  requestEnvelope: () => ReturnType<
    GiglApiClient['safeFetchEnvelopeWithAccessToken']
  >
) {
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const { envelope, response } = await requestEnvelope();
    if (response.ok) {
      return { envelope, response };
    }

    const canRetry =
      attempt + 1 < maxAttempts &&
      RETRYABLE_GIGL_QUOTE_STATUSES.has(response.status) &&
      !signal.aborted;
    if (canRetry) {
      io.log('warn', 'GIGL quote request failed; retrying', {
        attempt: attempt + 1,
        status: response.status,
      });
      await discardRetryableResponseBody(response);
      await waitForQuoteRetryDelay(GIGL_QUOTE_RETRY_DELAY_MS, signal);
      continue;
    }

    if (signal.aborted) {
      await discardRetryableResponseBody(response);
      throw signal.reason ?? new DOMException('Aborted', 'AbortError');
    }

    const error = response.bodyUsed
      ? ''
      : await response.text().catch(() => '');
    io.log('warn', 'GIGL quote request failed', {
      status: response.status,
      error,
    });
    throw new Error(`GIGL quote request failed (${response.status})`);
  }

  throw new Error('GIGL quote request failed');
}

export async function fetchGiglQuote(
  apiClient: GiglApiClient,
  io: GiglQuoteIo,
  tokenData: GiglToken,
  request: QuoteRequest,
  senderStation: GiglStation,
  receiverStation: GiglStation,
  pickupOption: PickupOptions,
  deliveryType: GiglDeliveryType,
  totalWeight: number,
  signal: AbortSignal
): Promise<ShippingQuote | null> {
  // Disable per-destination retries for unauthenticated schema benchmark probes
  // so 1 reserved quote-budget unit equals at most 1 `/price/v3` HTTP request.
  const maxAttempts = request.standardDoorOnly ? 1 : GIGL_QUOTE_MAX_ATTEMPTS;
  try {
    const { envelope } = await fetchGiglQuoteWithRetry(
      io,
      signal,
      maxAttempts,
      () =>
        apiClient.safeFetchEnvelopeWithAccessToken(
          `${apiClient.baseUrl}/price/v3`,
          apiClient.currentToken ?? tokenData,
          () => ({
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              SenderStationId: senderStation.StationId,
              ReceiverStationId: receiverStation.StationId,
              SenderLocation: {
                Latitude:
                  request.sender?.latitude ?? senderStation.Latitude ?? 6.5244,
                Longitude:
                  request.sender?.longitude ??
                  senderStation.Longitude ??
                  3.3792,
              },
              ReceiverLocation: {
                Latitude:
                  request.receiver.latitude ??
                  receiverStation.Latitude ??
                  6.5244,
                Longitude:
                  request.receiver.longitude ??
                  receiverStation.Longitude ??
                  3.3792,
              },
              VehicleType: getVehicleTypeForWeight(totalWeight),
              PickUpOptions: pickupOption,
              IsPriorityShipment: deliveryType === GiglDeliveryType.GoFaster,
              ShipmentItems: request.items.map((item) => ({
                ItemName: item.name,
                Description: item.description || item.name,
                Quantity: item.quantity,
                Weight: item.weight,
                Value: item.value,
                IsVolumetric: false,
                ShipmentType: ShipmentType.Regular,
                SpecialPackageId: GIGL_DEFAULT_SPECIAL_PACKAGE_ID,
              })),
            }),
            timeout: GIGL_QUOTE_TIMEOUT_MS,
            signal,
          })
        )
    );
    if (envelope?.status !== 200) {
      throw new Error(
        `GIGL quote request failed (${envelope?.status ?? 'unknown'})`
      );
    }
    const priceData = apiClient.parseEnvelopeData(
      envelope,
      giglSchemas.priceData,
      'price'
    );
    const pricing = priceGiglQuote(priceData.GrandTotal);
    const isStationPickup = pickupOption === PickupOptions.ServiceCentre;
    const serviceName =
      deliveryType === GiglDeliveryType.GoFaster ? 'GoFaster' : 'GoStandard';
    const stationPickupDisplayName = receiverStation.Address
      ? `GIG Logistics - Pickup at ${receiverStation.StationName} (${receiverStation.Address})`
      : `GIG Logistics - Pickup at ${receiverStation.StationName}`;
    return {
      id: io.generateQuoteId(),
      provider: 'GIGL',
      serviceTier: isStationPickup
        ? `Station Pickup - ${serviceName}`
        : serviceName,
      carrierName: 'GIG Logistics',
      displayName: isStationPickup
        ? `${stationPickupDisplayName} - ${serviceName}`
        : `GIG Logistics - ${serviceName}`,
      estimatedDays: 2,
      deliveryRange: '1-3 working days',
      minDays: 1,
      maxDays: 3,
      price: pricing.price,
      providerCost: pricing.providerCost,
      platformMargin: pricing.platformMargin,
      marginBasisPoints: pricing.marginBasisPoints,
      pricingVersion: pricing.pricingVersion,
      currency: 'NGN',
      pickupIncluded: true,
      insuranceIncluded: true,
      providerRateId: buildGiglProviderRateId({
        senderStationId: senderStation.StationId,
        receiverStationId: receiverStation.StationId,
        pickupOption,
        vehicleType: getVehicleTypeForWeight(totalWeight),
        deliveryType,
      }),
      expiresAt: io.getQuoteExpiry(1),
      stationId: isStationPickup ? receiverStation.StationId : undefined,
      stationName: isStationPickup ? receiverStation.StationName : undefined,
      stationAddress: isStationPickup ? receiverStation.Address : undefined,
      stationCode: isStationPickup ? receiverStation.StationCode : undefined,
      isStationPickup,
      // Keep pickupStation* aliases for existing app/API consumers while station* fields back DB persistence.
      pickupStationId: isStationPickup ? receiverStation.StationId : undefined,
      pickupStationName: isStationPickup
        ? receiverStation.StationName
        : undefined,
      pickupStationAddress: isStationPickup
        ? receiverStation.Address
        : undefined,
      pickupStationCode: isStationPickup
        ? receiverStation.StationCode
        : undefined,
      rawResponse: priceData,
    };
  } catch (error) {
    if (signal.aborted || isGiglAbortError(error)) {
      throw error;
    }
    io.log('error', 'Error fetching GIGL quote', { error: String(error) });
    throw error;
  }
}
