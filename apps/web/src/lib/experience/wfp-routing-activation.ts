export interface ActivatePromotedRoutingDescriptorsOptions {
  slugKey: string;
  effectiveDomain: string | null;
  previousR2Domain: string | null;
  descriptor: unknown;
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
 * restoring or deleting `domainKey` on slug-write failure ONLY when a pre-write R2
 * snapshot proves the previous state of `domainKey`.
 */
export async function activatePromotedRoutingDescriptors(
  options: ActivatePromotedRoutingDescriptorsOptions
): Promise<string[]> {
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

  try {
    await options.writeJsonObject(options.slugKey, options.descriptor);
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
  if (
    options.previousR2Domain &&
    options.previousR2Domain !== options.effectiveDomain &&
    options.deleteR2Object
  ) {
    await options.deleteR2Object(
      `routing/domains/${options.previousR2Domain}.json`
    );
  }
  return routingKeys;
}
