const ORDER_DATE_FUTURE_TOLERANCE_MS = 60_000;

export function validateOrderDate(orderDate: Date, now: Date) {
  if (Number.isNaN(orderDate.getTime())) {
    throw new Error('Invalid order date');
  }

  if (orderDate.getTime() > now.getTime() + ORDER_DATE_FUTURE_TOLERANCE_MS) {
    throw new Error('Order date cannot be in the future');
  }
}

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
