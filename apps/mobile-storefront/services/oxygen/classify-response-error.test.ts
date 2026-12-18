import {
  oxygenActionNotDispatchedCode,
  oxygenExistingBvnCode,
  oxygenProviderRejectionCode,
  oxygenRuntimeUnavailableCode,
} from '@baci/shared/oxygen';
import { throwOxygenResponseError } from './classify-response-error';
import { OxygenClientError } from './errors';

function jsonResponse(
  status: number,
  body: unknown
): Pick<Response, 'status' | 'json'> {
  return {
    status,
    json: async () => body,
  };
}

describe('throwOxygenResponseError', () => {
  it('classifies OXYGEN_STATEMENT_LINK_SENT on 409 action responses', async () => {
    await expect(
      throwOxygenResponseError(
        jsonResponse(409, { code: 'OXYGEN_STATEMENT_LINK_SENT' }),
        'POST',
        'workflows/actions'
      )
    ).rejects.toMatchObject({
      name: 'OxygenClientError',
      code: 'statement_link_sent',
      status: 409,
    });
  });

  it('classifies existing_bvn with not_dispatched dispatchState before generic checks', async () => {
    await expect(
      throwOxygenResponseError(
        jsonResponse(409, { code: oxygenExistingBvnCode }),
        'POST',
        'workflows/actions'
      )
    ).rejects.toMatchObject({
      code: 'existing_bvn',
      status: 409,
      dispatchState: 'not_dispatched',
    });
  });

  it('classifies sanitized 409 OXYGEN_PROVIDER_REJECTION with providerMessage and unknown dispatchState', async () => {
    await expect(
      throwOxygenResponseError(
        jsonResponse(409, {
          code: oxygenProviderRejectionCode,
          providerMessage: 'BVN does not match date of birth.',
        }),
        'POST',
        'workflows/actions'
      )
    ).rejects.toEqual(
      new OxygenClientError(
        'provider_rejected',
        409,
        'unknown',
        'BVN does not match date of birth.'
      )
    );
  });

  it('preserves definitive not_dispatched classification for OXYGEN_RUNTIME_UNAVAILABLE and action rejections', async () => {
    await expect(
      throwOxygenResponseError(
        jsonResponse(503, { code: oxygenRuntimeUnavailableCode }),
        'POST',
        'workflows/actions'
      )
    ).rejects.toMatchObject({
      code: 'http',
      status: 503,
      dispatchState: 'not_dispatched',
    });

    await expect(
      throwOxygenResponseError(
        jsonResponse(409, {
          code: oxygenActionNotDispatchedCode,
          dispatchState: 'not_dispatched',
        }),
        'POST',
        'workflows/actions'
      )
    ).rejects.toMatchObject({
      code: 'http',
      status: 409,
      dispatchState: 'not_dispatched',
    });
  });

  it('maps 401 to auth/not_dispatched and other 5xx errors to http/unknown', async () => {
    await expect(
      throwOxygenResponseError(jsonResponse(401, {}), 'GET', 'workflows')
    ).rejects.toMatchObject({
      code: 'auth',
      status: 401,
      dispatchState: 'not_dispatched',
    });

    await expect(
      throwOxygenResponseError(
        jsonResponse(502, {}),
        'POST',
        'workflows/actions'
      )
    ).rejects.toMatchObject({
      code: 'http',
      status: 502,
      dispatchState: 'unknown',
    });
  });
});
it('recognizes an exhausted eligibility read without recording response text', async () => {
  await expect(
    throwOxygenResponseError(
      jsonResponse(409, {
        code: 'OXYGEN_ELIGIBILITY_TIMEOUT',
        error: 'private',
      }),
      'POST',
      'workflows/actions'
    )
  ).rejects.toMatchObject({
    code: 'eligibility_timeout',
    status: 409,
    providerMessage: undefined,
  });
});
