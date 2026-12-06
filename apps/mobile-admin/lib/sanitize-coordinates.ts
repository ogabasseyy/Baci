export function sanitizeCoordinates(
  latitude?: number,
  longitude?: number
): { latitude?: number; longitude?: number } {
  if (
    typeof latitude !== 'number' ||
    typeof longitude !== 'number' ||
    !Number.isFinite(latitude) ||
    !Number.isFinite(longitude) ||
    Math.abs(latitude) > 90 ||
    Math.abs(longitude) > 180
  ) {
    return {};
  }
  return { latitude, longitude };
}
