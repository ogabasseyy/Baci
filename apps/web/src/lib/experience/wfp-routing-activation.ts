export interface ActivatePromotedRoutingDescriptorsOptions {
  slugKey: string;
  effectiveDomain: string | null;
  effectiveDomains?: readonly string[];
  previousR2Domain: string | null;
  previousR2Domains?: readonly string[];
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
 * Writes every active custom-domain descriptor before the slug descriptor during promotion,
 * persists `pendingSupersededDomains` on `slugKey` BEFORE deleting superseded domains
 * so retries never lose track of failed cleanups, and restores/deletes written `domainKey`s
 * on slug-write failure only when a pre-write R2 snapshot proves their prior state.
 */
export async function activatePromotedRoutingDescriptors(
  options: ActivatePromotedRoutingDescriptorsOptions
): Promise<string[]> {
  const targetDomains = Array.from(
    new Set(
      (
        options.effectiveDomains ??
        (options.effectiveDomain ? [options.effectiveDomain] : [])
      )
        .map((d) => d.trim().toLowerCase())
        .filter(Boolean)
    )
  );
  const targetSet = new Set(targetDomains);
  const supersededDomains = Array.from(
    new Set(
      [
        ...(options.previousR2Domain ? [options.previousR2Domain] : []),
        ...(options.previousR2Domains ?? []),
        ...(options.pendingSupersededDomains ?? []),
      ]
        .map((d) => d.trim().toLowerCase())
        .filter((d) => Boolean(d) && !targetSet.has(d))
    )
  );
  if (supersededDomains.length > 0 && !options.deleteR2Object) {
    throw new Error('WFP_DOMAIN_DESCRIPTOR_DELETE_UNAVAILABLE');
  }

  const routingKeys: string[] = [];
  const wroteDomainKeys: string[] = [];
  const hasPriorDomainSnapshot = Boolean(options.getR2Object);
  const priorDomainBytesByKey = new Map<string, Uint8Array | null>();

  const rollbackWrittenDomains = async () => {
    if (!hasPriorDomainSnapshot) return;
    for (const domainKey of [...wroteDomainKeys].reverse()) {
      const priorBytes = priorDomainBytesByKey.get(domainKey) ?? null;
      try {
        if (priorBytes !== null) {
          await options.putR2Object(
            domainKey,
            priorBytes,
            'application/json; charset=utf-8'
          );
        } else if (options.deleteR2Object) {
          await options.deleteR2Object(domainKey);
        }
      } catch {
        // Preserve primary promotion failure for failure-audit path.
      }
    }
  };

  try {
    for (const dom of targetDomains) {
      const domainKey = `routing/domains/${dom}.json`;
      if (options.getR2Object) {
        priorDomainBytesByKey.set(
          domainKey,
          await options.getR2Object(domainKey)
        );
      }
      await options.writeJsonObject(domainKey, {
        ...options.descriptor,
        customDomain: dom,
      });
      wroteDomainKeys.push(domainKey);
      routingKeys.push(domainKey);
    }

    const baseSlugDescriptor =
      targetDomains.length > 1
        ? { ...options.descriptor, activeDomains: targetDomains }
        : options.descriptor;
    const slugDescriptorWithCleanupMarker =
      supersededDomains.length > 0
        ? { ...baseSlugDescriptor, pendingSupersededDomains: supersededDomains }
        : baseSlugDescriptor;

    await options.writeJsonObject(
      options.slugKey,
      slugDescriptorWithCleanupMarker
    );
  } catch (writeErr) {
    await rollbackWrittenDomains();
    throw writeErr;
  }

  routingKeys.push(options.slugKey);
  if (supersededDomains.length > 0 && options.deleteR2Object) {
    for (const oldDom of supersededDomains) {
      await options.deleteR2Object(`routing/domains/${oldDom}.json`);
    }
    const cleanSlugDescriptor =
      targetDomains.length > 1
        ? { ...options.descriptor, activeDomains: targetDomains }
        : options.descriptor;
    try {
      await options.writeJsonObject(options.slugKey, cleanSlugDescriptor);
    } catch {
      // Deletion already succeeded; idempotent marker cleanup is non-fatal.
    }
  }
  return routingKeys;
}
