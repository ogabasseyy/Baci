-- A read increments view_count. It must not advertise a new article revision
-- in sitemaps or structured data, or invalidate an editor's concurrency check.
-- Preserve the existing timestamp behavior for every other update, including
-- a content change that happens to update the counter in the same statement.
SET LOCAL lock_timeout = '3s';
CREATE OR REPLACE TRIGGER trigger_blog_posts_updated_at
BEFORE UPDATE ON public.blog_posts
FOR EACH ROW
WHEN (
  OLD.view_count IS NOT DISTINCT FROM NEW.view_count
  OR (to_jsonb(OLD) - 'view_count') IS DISTINCT FROM (to_jsonb(NEW) - 'view_count')
)
EXECUTE FUNCTION public.update_updated_at_column();
