import 'server-only';

export function pilotAllows(store: string, subject: string) {
  const raw = process.env.EKAETTE_CONTINUITY_PILOTS;
  if (raw === undefined) return true;
  try {
    const pilot = JSON.parse(raw)?.[store];
    return (
      pilot?.subject === subject &&
      Number.isSafeInteger(pilot.expires) &&
      pilot.expires > Date.now() / 1000
    );
  } catch {
    return false;
  }
}
