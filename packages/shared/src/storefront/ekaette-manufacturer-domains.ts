import { MANUFACTURERS } from './ekaette-manufacturer-domain-map';

export function getEkaetteManufacturerDomain(brand: string | null | undefined) {
  return MANUFACTURERS.get(brand?.trim().toLowerCase() ?? '');
}
