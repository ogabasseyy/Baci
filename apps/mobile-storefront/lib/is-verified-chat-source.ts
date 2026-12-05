import { isEkaetteManufacturerHost } from '@baci/shared/storefront';

export function isVerifiedChatSource(value: string): boolean {
  try {
    const url = new URL(value);
    return (
      url.protocol === 'https:' &&
      !url.port &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash &&
      url.href.length <= 240 &&
      isEkaetteManufacturerHost(url.hostname)
    );
  } catch {
    return false;
  }
}
