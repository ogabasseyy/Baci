export function isBlogPostIndexable(post: {
  seo_noindex?: boolean | null;
}): boolean {
  return post.seo_noindex !== true;
}
