import { OxygenClientError } from './errors';
import { setup, snapshot } from './workflow.test-support';

it('refreshes authoritative snapshot state on 409 conflict and preserves the error', async () => {
  const { controller, client } = setup();
  await controller.initialize();
  const refreshedSnapshot = {
    ...snapshot,
    version: 2,
    stage: 'eligibility_required' as const,
    state: {
      validated: true,
      eligibilityStatus: 'failed' as const,
    },
  };
  client.snapshot
    .mockResolvedValueOnce(snapshot)
    .mockResolvedValueOnce(refreshedSnapshot);
  client.action.mockRejectedValueOnce(
    new OxygenClientError('statement_link_sent', 409)
  );

  await controller.execute({ action: 'refresh_eligibility' });

  expect(client.snapshot).toHaveBeenCalledTimes(3);
  expect(controller.getState().snapshot).toEqual(refreshedSnapshot);
  expect(controller.getState().error).toMatchObject({
    code: 'statement_link_sent',
    status: 409,
  });
});
