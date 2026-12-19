import { createQuery } from './order-sync.test-helpers';
export function createCursorQuery(
  response: unknown = { data: { id: 'integration-1' }, error: null }
) {
  return createQuery(response);
}
