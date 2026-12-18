import type { Pool } from 'pg';
import type { createOpaqueVault } from './opaque-vault.ts';
import type { SealedSession } from './session-vault.ts';

export function createTransactionStorage(
  pool: Pick<Pool, 'query'>,
  opaque: ReturnType<typeof createOpaqueVault>
) {
  return {
    async putTransaction(idHash: string, browserHash: string, value: unknown) {
      await pool.query(
        "INSERT INTO builder_authorization.transactions(id_hash,browser_hash,sealed,expires_at) VALUES($1,$2,$3,now()+interval '10 minutes')",
        [idHash, browserHash, opaque.seal(value, `transaction:${idHash}`)]
      );
    },
    async putOnboardingReceipt(marker: string, receipt: string, value: string) {
      await pool.query(
        "INSERT INTO builder_authorization.transactions(id_hash,browser_hash,sealed,expires_at) VALUES($1,$1,$2,now()+interval '10 minutes'),($3,$3,$4,now()+interval '10 minutes')",
        [
          marker,
          opaque.seal(true, `transaction:${marker}`),
          receipt,
          opaque.seal(value, `transaction:${receipt}`),
        ]
      );
    },
    async takeTransaction(idHash: string, browserHash: string) {
      const r = await pool.query<{ sealed: SealedSession }>(
        'DELETE FROM builder_authorization.transactions WHERE id_hash=$1 AND browser_hash=$2 AND expires_at>now() RETURNING sealed',
        [idHash, browserHash]
      );
      return r.rows[0]
        ? opaque.open(r.rows[0].sealed, `transaction:${idHash}`)
        : null;
    },
    async readTransaction(idHash: string, browserHash: string) {
      const r = await pool.query<{ sealed: SealedSession }>(
        'SELECT sealed FROM builder_authorization.transactions WHERE id_hash=$1 AND browser_hash=$2 AND expires_at>now()',
        [idHash, browserHash]
      );
      return r.rows[0]
        ? opaque.open(r.rows[0].sealed, `transaction:${idHash}`)
        : null;
    },
  };
}
