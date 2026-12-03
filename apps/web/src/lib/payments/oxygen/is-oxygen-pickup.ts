export function isOxygenPickup(method: string | null) {
  return (
    method === 'pickup' || method === 'pickup_station' || method === 'airport'
  );
}
