/** Returns a canonical deduplication key for a resolved PDP image preload URL. */
export function getDirectProductPreloadKey(src: string): string {
  return `direct:${src}`;
}
