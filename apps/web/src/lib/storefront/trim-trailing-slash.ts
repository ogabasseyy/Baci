/** Remove trailing slashes from storefront base and page URLs for JSON-LD @id values. */
export function trimTrailingSlash(url: string): string {
  return url.replace(/\/+$/, '');
}
