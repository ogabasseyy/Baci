import { expect, it, vi } from 'vitest';
import { orchestrateInitRooms } from './init-rooms-orchestrator';
import { buildEventConfig } from './room-gameplay.test-support';

it.each([
  'v1_pg_admissions',
  'v2_edge_manifest',
] as const)('requires source control at freeze only for live manifest admission (%s)', async (admissionSettlementVersion) => {
  const config = await buildEventConfig({ admissionSettlementVersion });
  const coordinator =
    vi.fn<(url: string, init?: RequestInit) => Promise<Response>>();
  coordinator
    .mockResolvedValueOnce(
      Response.json({ status: 'reserved', provisioningEpoch: 2 })
    )
    .mockResolvedValueOnce(new Response(null, { status: 204 }));

  await orchestrateInitRooms({
    config,
    roomIds: ['room'],
    getCoordinatorStub: () => ({ fetch: coordinator }),
    getRoomStub: () => ({
      fetch: vi.fn().mockResolvedValue(new Response(null, { status: 204 })),
    }),
  });

  const freeze = coordinator.mock.calls[1];
  expect(freeze?.[0]).toMatch(/commit$/);
  const body = JSON.parse(String(freeze?.[1]?.body));
  expect(body.sourceControlRequired).toBe(
    admissionSettlementVersion === 'v2_edge_manifest' ? true : undefined
  );
});
