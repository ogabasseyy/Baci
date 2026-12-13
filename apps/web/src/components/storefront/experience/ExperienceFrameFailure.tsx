export function ExperienceFrameFailure({
  host,
  expired,
}: {
  host: boolean;
  expired: boolean;
}) {
  return (
    <p role="alert">
      {host
        ? 'Custom storefront unavailable. Continue in the native store.'
        : expired
          ? 'Preview expired. Create a fresh owner launch.'
          : 'Preview unavailable. Reopen the preview to check access.'}
    </p>
  );
}
