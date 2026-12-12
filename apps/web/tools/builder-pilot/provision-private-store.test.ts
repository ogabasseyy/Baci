import { expect, it, vi } from 'vitest';
import { provisionPrivatePilotStore } from './provision-private-store';

const connectionId = 'e7de7486-e898-4d29-a5a1-471f88fd6368';
const merchantId = 'a0e1911d-a039-4d5c-aded-b5b0e56dea77';
const version = '589194b3-a1fb-475a-abae-77edd2c3ae49';

it('uses the existing private draft transaction with a stable retry key', async () => {
  const rpc = vi.fn().mockResolvedValue({
    data: {
      storefrontId: merchantId,
      version: `draft:${version}`,
      changedPages: ['home'],
      status: 'draft',
    },
  });
  const client = { rpc };
  const input = {
    connectionId,
    businessName: 'Pilot Studio',
    requestedSlug: 'pilot-studio',
  };
  await expect(provisionPrivatePilotStore(client, input)).resolves.toBe(
    merchantId
  );
  await expect(provisionPrivatePilotStore(client, input)).resolves.toBe(
    merchantId
  );
  expect(rpc.mock.calls[0]).toEqual(rpc.mock.calls[1]);
  expect(rpc).toHaveBeenCalledWith('builder_create_draft', {
    p_connection: connectionId,
    p_version: 1,
    p_retry_key: connectionId,
    p_input: {
      businessName: 'Pilot Studio',
      requestedSlug: 'pilot-studio',
      businessType: 'electronics',
      country: 'NG',
    },
    p_config: expect.objectContaining({
      root: {
        props: { rendererVersion: 'baci-home-six-v1', title: 'Pilot Studio' },
      },
    }),
  });
});
