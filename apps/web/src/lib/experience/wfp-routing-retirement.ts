export async function retirePublishedRoutingDescriptors(options: {
  slugKey: string;
  actorUserId: string;
  merchantId: string;
  merchantSlug: string;
  domainsToRetire: readonly string[];
  deleteR2Object: (key: string) => Promise<void>;
  insertAuditRow: (row: Record<string, unknown>) => PromiseLike<{
    error: unknown;
  }>;
}): Promise<{ retiredKeys: string[] }> {
  const retiredKeys: string[] = [];
  const writeUnpublishAudit = (
    status: 'success' | 'failure',
    errorMessage?: string
  ) =>
    options.insertAuditRow({
      user_id: options.actorUserId,
      merchant_id: options.merchantId,
      action: 'storefront_worker_unpublish',
      resource_type: 'storefront_worker',
      resource_id: options.merchantSlug,
      changes: { retiredKeys, merchantSlug: options.merchantSlug },
      status,
      ...(errorMessage ? { error_message: errorMessage } : {}),
    });

  // Delete custom-domain descriptors BEFORE slug descriptor so `slugKey` stays discoverable on retry.
  try {
    for (const dom of options.domainsToRetire) {
      const domainKey = `routing/domains/${dom}.json`;
      await options.deleteR2Object(domainKey);
      retiredKeys.push(domainKey);
    }
    await options.deleteR2Object(options.slugKey);
    retiredKeys.push(options.slugKey);
  } catch {
    const failAudit = await writeUnpublishAudit(
      'failure',
      'R2 routing descriptor deletion failed during storefront unpublish'
    );
    if (failAudit.error) {
      throw new Error('WFP_UNPUBLISH_AND_AUDIT_FAILED');
    }
    throw new Error('WFP_UNPUBLISH_FAILED');
  }
  const auditInsert = await writeUnpublishAudit('success');
  if (auditInsert.error) {
    throw new Error('WFP_AUDIT_LOG_WRITE_FAILED');
  }
  return { retiredKeys };
}
