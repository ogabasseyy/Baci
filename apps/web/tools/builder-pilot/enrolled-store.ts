import type { Pool } from 'pg';
import {
  type PilotEnrollment,
  pilotEnrollmentSchema,
} from '../../src/schemas/pilot-enrollment-schema.ts';
import { getLinkedUser } from '../builder-auth/user-client.ts';

export type ProvisionPilotDraft = (
  client: Pick<Awaited<ReturnType<typeof getLinkedUser>>['client'], 'rpc'>,
  input: { connectionId: string; businessName: string; requestedSlug: string }
) => Promise<string>;

/** The internal row records exactly one enrollment. It has no OIDC grant or session. */
export function createEnrolledPilotStore(
  pool: Pick<Pool, 'query'>,
  supabase: Parameters<typeof getLinkedUser>[0],
  input: PilotEnrollment,
  existingActorUserId: string,
  provisionDraft: ProvisionPilotDraft
) {
  const enrollment = pilotEnrollmentSchema.parse(input);
  const connectionId = enrollment.enrollmentId;
  const grantId = `pilot-private-store:${connectionId}`;
  const unavailable = () => Error('PRIVATE_STORE_PROVISIONING_UNAVAILABLE');

  async function readBinding() {
    const result = await pool.query<{
      actorUserId: string;
      merchantId: string | null;
      status: string;
    }>(
      `SELECT actor_user_id AS "actorUserId", allowed_merchant_ids[1] AS "merchantId", status
       FROM builder_authorization.connections
       WHERE id=$1 AND provider_grant_id=$2 AND allow_create_store`,
      [connectionId, grantId]
    );
    return result.rows[0] ?? null;
  }

  return {
    async readTarget() {
      const binding = await readBinding();
      return binding?.merchantId && binding.status === 'revoked'
        ? { actorUserId: binding.actorUserId, merchantId: binding.merchantId }
        : null;
    },
    async provision(actorUserId: string, accessToken: string) {
      const { user, client } = await getLinkedUser(supabase, accessToken);
      const createdAt = Date.parse(user.created_at);
      if (
        user.id !== actorUserId ||
        user.id === existingActorUserId ||
        !user.email_confirmed_at ||
        !Number.isFinite(createdAt) ||
        createdAt < enrollment.notBefore ||
        user.email?.toLowerCase() !== enrollment.email
      )
        throw unavailable();
      const saved = await readBinding();
      if (saved && saved.actorUserId !== actorUserId) throw unavailable();
      if (!saved?.merchantId) {
        const existing = await client
          .from('merchants')
          .select('id')
          .eq('user_id', actorUserId)
          .maybeSingle();
        if (existing.error || existing.data) {
          // An overlapping callback may have committed this same allocation.
          const committed = await readBinding();
          if (
            existing.error ||
            committed?.merchantId !== existing.data?.id ||
            !existing.data
          )
            throw unavailable();
        }
      }
      // Retrying a verified approval keeps the same actor and SQL retry key.
      // An unrelated owner or a finalized allocation cannot be replaced.
      await pool.query(
        `INSERT INTO builder_authorization.connections
           (id,actor_user_id,provider_grant_id,scopes,allow_create_store,expires_at)
         VALUES ($1,$2,$3,ARRAY['storefront.read','storefront.write'],true,now()+interval '5 minutes')
         ON CONFLICT (id) DO UPDATE SET expires_at=EXCLUDED.expires_at
         WHERE connections.actor_user_id=EXCLUDED.actor_user_id
           AND connections.provider_grant_id=EXCLUDED.provider_grant_id
           AND connections.allow_create_store AND connections.status='active'
           AND cardinality(connections.allowed_merchant_ids)=0`,
        [connectionId, actorUserId, grantId]
      );
      const binding = await readBinding();
      if (binding?.actorUserId !== actorUserId) throw unavailable();
      let merchantId = binding.merchantId;
      if (!merchantId) {
        try {
          merchantId = await provisionDraft(client, {
            connectionId,
            businessName: enrollment.businessName,
            requestedSlug: enrollment.requestedSlug,
          });
        } catch {
          // A response can be lost after commit, or another callback can retire
          // the internal connection before this callback reaches the RPC.
          const committed = await readBinding();
          if (committed?.actorUserId !== actorUserId || !committed.merchantId)
            throw unavailable();
          merchantId = committed.merchantId;
        }
      }
      const result = await client
        .from('merchants')
        .select('id')
        .eq('id', merchantId)
        .eq('user_id', actorUserId)
        .eq('is_published', false)
        .maybeSingle();
      if (result.error || result.data?.id !== merchantId) throw unavailable();
      await pool.query(
        `UPDATE builder_authorization.connections
         SET status='revoked', revoked_at=now(), grant_version=grant_version+1
         WHERE id=$1 AND actor_user_id=$2 AND provider_grant_id=$3
           AND allowed_merchant_ids=ARRAY[$4::uuid] AND status='active'`,
        [connectionId, actorUserId, grantId, merchantId]
      );
      return merchantId;
    },
  };
}
