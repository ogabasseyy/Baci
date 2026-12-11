export function selectRoomsForSeal<Room extends { status: string }>(
  pendingRows: readonly Room[],
  limit = pendingRows.length
): Room[] {
  const retryRoom = pendingRows.find((r) => r.status === 'retry');
  if (!retryRoom || limit < 2) return pendingRows.slice(0, limit);

  const archivingRoom = pendingRows.find((r) => r.status === 'archiving');
  if (archivingRoom) {
    // Give both queues a slot before filling the rest in attempt order.
    return [
      archivingRoom,
      retryRoom,
      ...pendingRows.filter(
        (room) => room !== archivingRoom && room !== retryRoom
      ),
    ].slice(0, limit);
  }

  const pending = pendingRows.filter((r) => r.status !== 'retry');
  if (!pending.length) return pendingRows.slice(0, limit);
  return [...pending.slice(0, limit - 1), retryRoom];
}
