export function matchesPhoneModel(listing: string, requested: string) {
  return (
    listing === requested ||
    (requested === 'iphone se' && listing.startsWith('iphone se ')) ||
    listing.replace(/ (?:4g|5g|lte)$/, '') === requested
  );
}
