import 'server-only';
import { jumiaPreflightProofRpcSchemas } from '@/schemas/jumia/preflight-proof-rpc';
import {
  discardJumiaPreflightBody,
  readBoundedJumiaPreflightJson,
} from './jumia-preflight-bounded-json';
import { parseJumiaPreflightObservationTicket } from './jumia-preflight-observation-ticket';

function canonicalTicket(value: unknown) {
  const ticket = parseJumiaPreflightObservationTicket(value);
  if (!ticket) return undefined;
  const { scope } = ticket;
  const ids = [
    ticket.observationId,
    scope.integrationId,
    scope.merchantId,
    scope.authorizationId,
  ];
  if (ticket.kind === 'accepted-proof')
    ids.push(ticket.scope.batchId, ticket.scope.epochId);
  return ids.every(
    (id) => jumiaPreflightProofRpcSchemas.uuid.safeParse(id).success
  )
    ? ticket
    : undefined;
}

// The SDK otherwise turns an empty HTTP 200 body into a successful SQL null.
// Feed it a fresh bounded response only after witnessing actual JSON on wire.
async function checkedResponse(
  response: Response,
  signal: AbortSignal,
  remaining: () => number
): Promise<Response> {
  if (response.status !== 200) {
    discardJumiaPreflightBody(response.body);
    throw new Error('Unconfirmed RPC response');
  }
  const read = await readBoundedJumiaPreflightJson(response, signal, remaining);
  // None of the proof RPCs return numbers; JSON.stringify would otherwise
  // turn an overflowing number into a null acknowledgement.
  if (read.kind !== 'json' || typeof read.body === 'number')
    throw new Error('Unconfirmed RPC response');
  return Response.json(read.body);
}

export const proofRpcResult = { canonicalTicket, checkedResponse };
