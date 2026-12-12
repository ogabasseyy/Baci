// The static category comparison route takes precedence over [productSlug].
export function isBlogSmartphoneProductPath(path: string): boolean {
  return /^\/smartphones\/(?!compare\/?$)[a-z0-9-]+\/?$/.test(path);
}
