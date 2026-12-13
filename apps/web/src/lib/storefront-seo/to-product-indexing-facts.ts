export function toProductIndexingFacts({
  isStorePublished,
  status,
  name,
  canonicalUrl,
}: {
  isStorePublished: boolean | null | undefined;
  status: string | null | undefined;
  name: string | null | undefined;
  canonicalUrl: string | null | undefined;
}) {
  return {
    isStorePublished: isStorePublished === true,
    isActive: status === 'active' || status === 'archived',
    name: name?.trim() || null,
    canonicalUrl: canonicalUrl?.trim() || null,
  };
}
