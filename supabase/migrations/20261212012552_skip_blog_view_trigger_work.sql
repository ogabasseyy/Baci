-- The view RPC targets only view_count. Skip the timestamp trigger entirely
-- for that statement, without serializing the article body under a row lock.
-- Include all other writable fields so a combined edit still advances updated_at.
-- The replay suite flags new fields that need to be added to this trigger.
SET LOCAL lock_timeout = '3s';
DO $$
DECLARE
  tracked_columns text;
BEGIN
  SELECT string_agg(quote_ident(attname), ', ' ORDER BY attnum)
    INTO tracked_columns
  FROM pg_catalog.pg_attribute
  WHERE attrelid = 'public.blog_posts'::regclass
    AND attnum > 0 AND NOT attisdropped AND attgenerated = ''
    AND attname <> 'view_count';

  EXECUTE format(
    'CREATE OR REPLACE TRIGGER trigger_blog_posts_updated_at
     BEFORE UPDATE OF %s ON public.blog_posts
     FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column()',
    tracked_columns
  );
END;
$$;
