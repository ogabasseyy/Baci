export function isArchiveEventId(eventId: string): boolean {
  return (
    eventId.length > 0 &&
    eventId !== '.' &&
    eventId !== '..' &&
    !/[^A-Za-z0-9._~-]/.test(eventId)
  );
}
