export function matchesPhoneModel(listing: string, requested: string) {
  return (
    listing === requested ||
    (requested === 'iphone se' && listing.startsWith('iphone se ')) ||
    (listing.startsWith('galaxy ') &&
      listing.replace(/ (?:5g|lte)$/, '') === requested)
  );
}
