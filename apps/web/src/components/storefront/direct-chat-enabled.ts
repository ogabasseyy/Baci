export function directChatEnabled(storeSlug?: string) {
  return (
    storeSlug === 'ogabassey' &&
    process.env.NEXT_PUBLIC_OGABASSEY_DIRECT_CHAT === 'true'
  );
}
