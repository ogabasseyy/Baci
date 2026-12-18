import {
  oxygenActionNotDispatchedCode,
  oxygenExistingBvnCode,
  oxygenRuntimeUnavailableCode,
} from '@baci/shared/oxygen';
import { z } from 'zod';
import { oxygenProviderRejectionSchema } from '@/schemas/oxygen-provider-rejection';
import { OxygenClientError } from './errors';

export async function throwOxygenResponseError(
  response: Pick<Response, 'status' | 'json'>,
  method: string,
  path: string
): Promise<never> {
  const actionRejection =
    [409, 503].includes(response.status) &&
    method === 'POST' &&
    path === 'workflows/actions'
      ? await Promise.resolve()
          .then(() => response.json())
          .catch(() => null)
      : null;

  if (
    response.status === 409 &&
    z
      .object({ code: z.literal('OXYGEN_ELIGIBILITY_TIMEOUT') })
      .safeParse(actionRejection).success
  )
    throw new OxygenClientError('eligibility_timeout', 409);
  if (
    response.status === 409 &&
    z
      .object({ code: z.literal('OXYGEN_STATEMENT_LINK_SENT') })
      .safeParse(actionRejection).success
  ) {
    throw new OxygenClientError('statement_link_sent', 409);
  }

  if (
    response.status === 409 &&
    z
      .object({ code: z.literal(oxygenExistingBvnCode) })
      .safeParse(actionRejection).success
  ) {
    throw new OxygenClientError('existing_bvn', 409, 'not_dispatched');
  }

  if (response.status === 409) {
    const providerRejection =
      oxygenProviderRejectionSchema.safeParse(actionRejection);
    if (providerRejection.success) {
      throw new OxygenClientError(
        'provider_rejected',
        409,
        'unknown',
        providerRejection.data.providerMessage
      );
    }
  }

  const definitiveRejection =
    actionRejection !== null
      ? z
          .union([
            z.object({ code: z.literal(oxygenRuntimeUnavailableCode) }),
            z.object({
              code: z.enum([
                'OXYGEN_ACTIVE_LOAN',
                oxygenActionNotDispatchedCode,
              ]),
              dispatchState: z.literal('not_dispatched'),
            }),
          ])
          .safeParse(actionRejection).success
      : false;

  throw new OxygenClientError(
    response.status === 401 ? 'auth' : 'http',
    response.status,
    definitiveRejection || [400, 401, 403, 429].includes(response.status)
      ? 'not_dispatched'
      : 'unknown'
  );
}
