import 'server-only';
import { normalizeHttpsOrigin } from './commerce-context-bindings';
import { keyFor } from './continuity-key';

export function continuityEnabled(store: string) {
  return Boolean(
    keyFor(store) && normalizeHttpsOrigin(process.env.EKAETTE_CONTINUITY_ORIGIN)
  );
}
