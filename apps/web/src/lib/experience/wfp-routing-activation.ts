export interface ActivatePromotedRoutingDescriptorsOptions {
  slugKey: string;
  effectiveDomain: string | null;
  previousR2Domain: string | null;
  pendingSupersededDomains?: readonly string[];
  descriptor: Record<string, unknown>;
  writeJsonObject: (key: string, value: unknown) => Promise<void>;
  getR2Object?: (key: string) => Promise<Uint8Array | null>;
  putR2Object: (
    key: string,
    bytes: Uint8Array,
    contentType: string
  ) => Promise<void>;
  deleteR2Object?: (key: string) => Promise<void>;
}

/**
 * Writes the custom-domain descriptor before the slug descriptor during promotion,
 * persists `pendingSupersededDomains` on `slugKey` BEFORE deleting superseded domains
 * so retries never lose track of failed cleanups, and restores/deletes `domainKey` on
 * slug-write failure only when a pre-write R2 snapshot proves its prior state.
 */
export async function activatePromotedRoutingDescriptors(
  options: ActivatePromotedRoutingDescriptorsOptions
): Promise<string[]> {
  const supersededDomains = Array.from(
    new Set([
      ...(options.previousR2Domain &&
      options.previousR2Domain !== options.effectiveDomain
        ? [options.previousR2Domain]
        : []),
      ...(options.pendingSupersededDomains ?? []).filter(
        (d) => d && d !== options.effectiveDomain
      ),
    ])
  );
  if (supersededDomains.length > 0 && !options.deleteR2Object) {
    throw new Error('WFP_DOMAIN_DESCRIPTOR_DELETE_UNAVAILABLE');
  }

  const routingKeys: string[] = [];
  let wroteDomainKey: string | null = null;
  const hasPriorDomainSnapshot = Boolean(options.getR2Object);
  let priorDomainBytes: Uint8Array | null = null;

  if (options.effectiveDomain) {
    wroteDomainKey = `routing/domains/${options.effectiveDomain}.json`;
    if (options.getR2Object) {
      priorDomainBytes = await options.getR2Object(wroteDomainKey);
    }
    await options.writeJsonObject(wroteDomainKey, options.descriptor);
    routingKeys.push(wroteDomainKey);
  }

  const slugDescriptorWithCleanupMarker =
    supersededDomains.length > 0
      ? { ...options.descriptor, pendingSupersededDomains: supersededDomains }
      : options.descriptor;

  try {
    await options.writeJsonObject(
      options.slugKey,
      slugDescriptorWithCleanupMarker
    );
  } catch (slugErr) {
    if (wroteDomainKey && hasPriorDomainSnapshot) {
      try {
        if (priorDomainBytes !== null) {
          await options.putR2Object(
            wroteDomainKey,
            priorDomainBytes,
            'application/json; charset=utf-8'
          );
        } else if (options.deleteR2Object) {
          await options.deleteR2Object(wroteDomainKey);
        }
      } catch {
        // Preserve primary slug-write failure for failure-audit path.
      }
    }
    throw slugErr;
  }

  routingKeys.push(options.slugKey);
  if (supersededDomains.length > 0 && options.deleteR2Object) {
    for (const oldDom of supersededDomains) {
      await options.deleteR2Object(`routing/domains/${oldDom}.json`);
    }
    try {
      await options.writeJsonObject(options.slugKey, options.descriptor);
    } catch {
      // Deletion already succeeded; idempotent marker cleanup is non-fatal.
    }
  }
  return routingKeys;
}
