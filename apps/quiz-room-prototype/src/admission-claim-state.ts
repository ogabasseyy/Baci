export type ClaimState = 'pending' | 'committed' | 'released';
export type ClaimAction = 'reserve' | 'commit' | 'release';
export function changeClaim(
  previous: ClaimState | undefined,
  action: ClaimAction
): ClaimState {
  if (previous === 'committed' || previous === 'released') return previous;
  if (action === 'release') return 'released';
  if (previous === 'pending' && action === 'commit') return 'committed';
  if (action === 'reserve') return 'pending';
  throw new Error('Missing admission reservation');
}
