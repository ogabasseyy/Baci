import { createPrivateHome } from '../../src/lib/website-builder/create-private-home';
import { builderInputSchemas } from '../../src/schemas/builder-mcp';
import { builderDraftResultSchema } from '../../src/schemas/builder-mcp-results';
import type { ProvisionPilotDraft } from './enrolled-store';

/** Uses the existing draft transaction and starter homepage under linked-user RLS. */
export const provisionPrivatePilotStore: ProvisionPilotDraft = async (
  client,
  { connectionId, businessName, requestedSlug }
) => {
  const { idempotencyKey, ...input } =
    builderInputSchemas.create_storefront_draft.parse({
      businessName,
      requestedSlug,
      businessType: 'electronics',
      country: 'NG',
      idempotencyKey: connectionId,
    });
  const { data, error } = await client.rpc('builder_create_draft', {
    p_connection: connectionId,
    p_version: 1,
    p_retry_key: idempotencyKey,
    p_input: input,
    p_config: createPrivateHome(input.businessName),
  });
  if (error) throw Error('PRIVATE_STORE_PROVISIONING_UNAVAILABLE');
  return builderDraftResultSchema.parse(data).storefrontId;
};
