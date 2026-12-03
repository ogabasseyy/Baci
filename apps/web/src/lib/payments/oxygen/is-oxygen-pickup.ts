export function isOxygenPickup(
  method: string | null,
  airportType: string | null
) {
  return (
    method === 'pickup' ||
    method === 'pickup_station' ||
    (method === 'airport' && airportType === 'pickup')
  );
}
