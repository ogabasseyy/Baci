export function buildJumiaFeedStatusToastMessage(data: {
  checked?: number;
  feeds?: Array<{ status: string }>;
  manualResolutionRequired?: Array<{ sellerSku: string | null }>;
}): string {
  const checked = data.checked ?? 0;
  const unavailable =
    data.feeds?.filter(
      ({ status }) => status === 'NOT_FOUND' || status === 'ERROR'
    ).length ?? 0;
  const parts: string[] = [];

  if (checked > 0) {
    const count = `${checked} Jumia feed${checked === 1 ? '' : 's'} checked`;
    const unavailableNote = unavailable
      ? `; status unavailable for ${unavailable}`
      : '';
    parts.push(
      `${count}${unavailableNote}. Listing approval is unverified. Check Vendor Center for listing status.`
    );
  }
  if (data.manualResolutionRequired?.length) {
    parts.push(
      'Some submissions have no confirmed receipt. Check Vendor Center and contact support if the listing is absent.'
    );
  }

  return parts.join(' ') || 'No pending Jumia product feeds found';
}
