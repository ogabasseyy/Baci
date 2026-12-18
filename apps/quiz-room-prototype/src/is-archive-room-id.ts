export function isArchiveRoomId(roomId: string): boolean {
  return roomId.length > 0 && !/[^A-Za-z0-9._~:-]/.test(roomId);
}
