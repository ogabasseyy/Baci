-- Recreate just the actual timestamp trigger on an isolated, empty copy.
-- Other publishing triggers and production rows are deliberately excluded.
BEGIN;
CREATE TEMP TABLE blog_view_test AS SELECT * FROM public.blog_posts WITH NO DATA;

DO $$
DECLARE
  definition text;
  modified_at timestamptz;
BEGIN
  SELECT pg_get_triggerdef(oid) INTO STRICT definition
  FROM pg_trigger
  WHERE tgrelid = 'public.blog_posts'::regclass
    AND tgname = 'trigger_blog_posts_updated_at';

  EXECUTE replace(definition, ' ON public.blog_posts ', ' ON pg_temp.blog_view_test ');
  INSERT INTO blog_view_test (title, view_count, updated_at)
  VALUES ('Guide', 0, '2025-01-01 00:00:00+00');

  UPDATE blog_view_test SET view_count = view_count + 1
    RETURNING updated_at INTO STRICT modified_at;
  IF modified_at IS DISTINCT FROM '2025-01-01 00:00:00+00'::timestamptz THEN
    RAISE EXCEPTION 'A page view changed the editorial timestamp';
  END IF;

  UPDATE blog_view_test SET view_count = 2, title = 'Updated guide'
    RETURNING updated_at INTO STRICT modified_at;
  IF modified_at IS DISTINCT FROM now() THEN
    RAISE EXCEPTION 'A simultaneous title edit was hidden';
  END IF;

  INSERT INTO blog_view_test (title, view_count, updated_at)
  VALUES ('Second', NULL, '2025-01-01 00:00:00+00');
  UPDATE blog_view_test SET seo_description = 'New summary' WHERE title = 'Second'
    RETURNING updated_at INTO STRICT modified_at;
  IF modified_at IS DISTINCT FROM now() THEN
    RAISE EXCEPTION 'Metadata edits must update the timestamp';
  END IF;
END;
$$;
ROLLBACK;
