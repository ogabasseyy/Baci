import { createJumiaBatchDetailGet } from './batch-detail-handler';

// A saved observation backend is deliberately not bound in production.
export const GET = createJumiaBatchDetailGet();
