import { Pool, type PoolConfig } from 'pg';

export function createPilotAuthPool(config: PoolConfig) {
  const pool = new Pool(config);
  pool.on('error', () => {
    // pg removes failed idle clients. A later query can establish a replacement.
  });
  return pool;
}
