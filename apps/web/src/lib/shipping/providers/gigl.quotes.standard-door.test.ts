import { describe, expect, it, vi } from 'vitest';
import type { GiglApiClient } from './gigl.auth';
import { GiglDeliveryType, PickupOptions } from './gigl.constants';
import { getGiglQuotes } from './gigl.quotes';
import type { GiglStationsService } from './gigl.stations';

describe('getGiglQuotes standardDoorOnly mode', () => {
  it('issues exactly one GoStandard HomeDelivery /price/v3 HTTP request with no express/station expansion and no phone/name/address fields', async () => {
    const capturedBodies: Record<string, unknown>[] = [];
    const apiClient = {
      baseUrl: 'https://gigl.example.test',
      currentToken: {
        token: 'tok',
        userId: 'u1',
        expiresAt: Date.now() + 60_000,
      },
      getApiToken: vi.fn(async () => ({
        token: 'tok',
        userId: 'u1',
        expiresAt: Date.now() + 60_000,
      })),
      safeFetchEnvelopeWithAccessToken: vi.fn(
        async (_url: string, _tok: unknown, initFactory: () => RequestInit) => {
          const init = initFactory();
          capturedBodies.push(
            JSON.parse(String(init.body ?? '{}')) as Record<string, unknown>
          );
          return {
            response: new Response('{}', { status: 200 }),
            envelope: { status: 200, data: { GrandTotal: 4000 } },
          };
        }
      ),
      parseEnvelopeData: vi.fn(() => ({ GrandTotal: 4000 })),
    } as unknown as GiglApiClient;

    const station = {
      StationId: 10,
      StationName: 'IKEJA',
      StationCode: 'IKJ',
      StateName: 'Lagos',
      Latitude: 6.6,
      Longitude: 3.35,
    };
    const stationsService = {
      findStationForCity: vi.fn(async () => station),
      resolveStationForLocation: vi.fn(async () => ({
        station,
        serviceCentres: [],
      })),
      getServiceCentres: vi.fn(),
    } as unknown as GiglStationsService;

    const quotes = await getGiglQuotes(
      apiClient,
      stationsService,
      {
        generateQuoteId: () => 'q-1',
        getQuoteExpiry: () => new Date(),
        log: vi.fn(),
      },
      {
        sessionId: 'schema-test',
        shipmentType: 'domestic',
        deliveryPreference: 'door',
        standardDoorOnly: true,
        sender: {
          name: '',
          phone: '',
          address: '',
          city: 'Ikeja',
          state: 'Lagos',
          country: 'Nigeria',
          countryCode: 'NG',
        },
        receiver: {
          name: '',
          phone: '',
          address: '',
          city: 'Abuja',
          state: 'Abuja',
          country: 'Nigeria',
          countryCode: 'NG',
        },
        items: [{ name: 'Item', quantity: 1, weight: 0.5, value: 100_000 }],
      }
    );

    expect(quotes).toHaveLength(1);
    expect(quotes[0]?.serviceTier).toBe('GoStandard');
    expect(quotes[0]?.isStationPickup).toBe(false);
    expect(apiClient.safeFetchEnvelopeWithAccessToken).toHaveBeenCalledTimes(1);
    expect(stationsService.getServiceCentres).not.toHaveBeenCalled();
    expect(capturedBodies[0]).toMatchObject({
      PickUpOptions: PickupOptions.HomeDelivery,
      IsPriorityShipment:
        GiglDeliveryType.GoStandard === GiglDeliveryType.GoFaster,
    });
    expect(JSON.stringify(capturedBodies[0])).not.toMatch(/phone|address/i);
  });
});
