import { describe, expect, it, vi } from 'vitest';
import type { GiglApiClient } from './gigl.auth';
import { PickupOptions } from './gigl.constants';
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
        safeFetch: vi.fn(),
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
      IsPriorityShipment: false,
    });
    expect(JSON.stringify(capturedBodies[0])).not.toMatch(/phone|address/i);
  });

  it('binds standardDoorOnly benchmark probes to distinct stationIds even when two GIGL stations share city and state', async () => {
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

    const lagosMainland = {
      StationId: 1,
      StationName: 'LAGOS MAINLAND',
      City: 'Lagos',
      StationCode: 'LGM',
      StateName: 'Lagos',
      Latitude: 6.6,
      Longitude: 3.35,
    };
    const lagosIsland = {
      StationId: 2,
      StationName: 'LAGOS ISLAND',
      City: 'Lagos',
      StationCode: 'LGI',
      StateName: 'Lagos',
      Latitude: 6.45,
      Longitude: 3.42,
    };
    const stationsById = new Map([
      [1, lagosMainland],
      [2, lagosIsland],
    ]);
    const stationsService = {
      findStationForCity: vi.fn(async () => lagosMainland),
      findStationById: vi.fn(
        async (id: number) => stationsById.get(id) ?? null
      ),
      resolveStationForLocation: vi.fn(async () => ({
        station: lagosMainland,
        serviceCentres: [],
      })),
      getServiceCentres: vi.fn(),
    } as unknown as GiglStationsService;

    const io = {
      generateQuoteId: () => 'q-1',
      getQuoteExpiry: () => new Date(),
      log: vi.fn(),
      safeFetch: vi.fn(),
    };

    for (const stationId of [1, 2]) {
      await getGiglQuotes(apiClient, stationsService, io, {
        sessionId: `schema-lagos-${stationId}`,
        shipmentType: 'domestic',
        deliveryPreference: 'door',
        standardDoorOnly: true,
        sender: {
          name: '',
          phone: '',
          address: '',
          city: 'Lagos',
          state: 'Lagos',
          country: 'Nigeria',
          countryCode: 'NG',
        },
        receiver: {
          name: '',
          phone: '',
          address: '',
          city: 'Lagos',
          state: 'Lagos',
          country: 'Nigeria',
          countryCode: 'NG',
          stationId,
        },
        items: [{ name: 'Item', quantity: 1, weight: 0.5, value: 100_000 }],
      });
    }

    expect(capturedBodies.map((body) => body.ReceiverStationId)).toEqual([
      1, 2,
    ]);
    expect(stationsService.resolveStationForLocation).not.toHaveBeenCalled();
  });

  it('does not retry transient 502/503/504 responses in standardDoorOnly mode so quote-volume reservations remain 1-to-1 with HTTP calls', async () => {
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
      safeFetchEnvelopeWithAccessToken: vi.fn(async () => ({
        response: new Response('Service Unavailable', { status: 503 }),
        envelope: null,
      })),
      parseEnvelopeData: vi.fn(),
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
      findStationById: vi.fn(async () => station),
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
        safeFetch: vi.fn(),
      },
      {
        sessionId: 'schema-503-no-retry',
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
          city: 'Ikeja',
          state: 'Lagos',
          country: 'Nigeria',
          countryCode: 'NG',
          stationId: 10,
        },
        items: [{ name: 'Item', quantity: 1, weight: 0.5, value: 100_000 }],
      }
    );

    expect(quotes).toEqual([]);
    expect(apiClient.safeFetchEnvelopeWithAccessToken).toHaveBeenCalledTimes(1);
  });
});
