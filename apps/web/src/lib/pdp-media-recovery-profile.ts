type PdpMediaStatus =
  | { kind: 'product'; mediaIncomplete?: boolean }
  | { kind: 'redirect' }
  | null;

/** Each cache scope applies its own profile, sharing only the recovery policy. */
export function pdpMediaRecoveryProfile(snapshot: PdpMediaStatus) {
  if (snapshot?.kind === 'product' && snapshot.mediaIncomplete) {
    return { stale: 30, revalidate: 30, expire: 600 };
  }
  return undefined;
}
