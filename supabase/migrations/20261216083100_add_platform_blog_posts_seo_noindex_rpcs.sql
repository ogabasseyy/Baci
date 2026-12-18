-- Allow platform blog atomic create/update RPCs to validate, persist, and return
-- `public.blog_posts.seo_noindex` while preserving SECURITY INVOKER RLS,
-- media-tombstone registration, and function grants.

BEGIN;

DROP FUNCTION IF EXISTS public.mutate_platform_blog_post_atomic(UUID, JSONB, TEXT[]);

CREATE FUNCTION public.mutate_platform_blog_post_atomic(
  p_post_id UUID, p_post_data JSONB, p_media_paths TEXT[]
)
RETURNS TABLE (
  id UUID, title TEXT, slug TEXT, content TEXT, excerpt TEXT,
  featured_image_url TEXT, featured_image_alt TEXT,
  featured_image_width INTEGER, featured_image_height INTEGER,
  featured_image_variants JSONB, category TEXT, tags TEXT[], keywords TEXT[],
  author_name TEXT, author_title TEXT, author_image_url TEXT, author_bio TEXT,
  status TEXT, seo_title TEXT, seo_description TEXT, seo_noindex BOOLEAN,
  focus_keyword TEXT, intent TEXT, intent_source TEXT, word_count INTEGER,
  reading_time_minutes INTEGER, view_count INTEGER, created_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ, published_at TIMESTAMPTZ
)
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path = ''
AS $function$
DECLARE
  v_key TEXT;
  v_assignments TEXT[] := '{}';
  v_updated RECORD;
  v_candidate TEXT;
  v_live TEXT[] := '{}';
  v_decoded_content TEXT;
  v_decoded_excerpt TEXT;
  v_decoded_featured TEXT;
  v_decoded_author TEXT;
  v_decoded_variants TEXT;
  v_lost TEXT[];
BEGIN
  PERFORM 1
    FROM public.blog_posts AS post
   WHERE post.id = p_post_id
     AND post.is_platform_post IS TRUE
     AND post.merchant_id IS NULL
     FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'platform_blog_post_not_found' USING ERRCODE = 'P0002';
  END IF;

  FOR v_key IN SELECT pg_catalog.jsonb_object_keys(p_post_data) LOOP
    IF v_key IN (
      'title', 'slug', 'content', 'excerpt', 'featured_image_url',
      'featured_image_alt', 'intent', 'intent_source', 'category',
      'author_name', 'author_title', 'author_image_url', 'author_bio',
      'status', 'seo_title', 'seo_description', 'focus_keyword'
    ) THEN
      v_assignments := v_assignments || pg_catalog.format('%I = ($1 ->> %L)', v_key, v_key);
    ELSIF v_key IN (
      'featured_image_width', 'featured_image_height', 'word_count', 'reading_time_minutes'
    ) THEN
      v_assignments := v_assignments || pg_catalog.format('%I = (($1 ->> %L)::integer)', v_key, v_key);
    ELSIF v_key = 'published_at' THEN
      v_assignments := v_assignments || pg_catalog.format('%I = (($1 ->> %L)::timestamptz)', v_key, v_key);
    ELSIF v_key = 'seo_noindex' THEN
      IF pg_catalog.jsonb_typeof(p_post_data -> v_key) NOT IN ('boolean', 'null') THEN
        RAISE EXCEPTION 'platform_blog_post_invalid_boolean: %', v_key USING ERRCODE = '22023';
      END IF;
      v_assignments := v_assignments || pg_catalog.format(
        '%I = COALESCE((($1 ->> %L)::boolean), false)', v_key, v_key);
    ELSIF v_key IN ('tags', 'keywords') THEN
      v_assignments := v_assignments || pg_catalog.format(
        '%I = (CASE WHEN ($1 -> %L) IS NULL OR ($1 -> %L) = ''null''::jsonb'
        ' THEN NULL ELSE ARRAY(SELECT pg_catalog.jsonb_array_elements_text($1 -> %L)) END)',
        v_key, v_key, v_key, v_key);
    ELSIF v_key = 'featured_image_variants' THEN
      v_assignments := v_assignments || pg_catalog.format(
        '%I = NULLIF(($1 -> %L), ''null''::jsonb)', v_key, v_key);
    ELSE
      RAISE EXCEPTION 'platform_blog_post_unknown_field: %', v_key USING ERRCODE = '22023';
    END IF;
  END LOOP;

  IF pg_catalog.array_length(v_assignments, 1) IS NULL THEN
    RAISE EXCEPTION 'platform_blog_post_empty_update' USING ERRCODE = '22023';
  END IF;

  EXECUTE 'UPDATE public.blog_posts AS post SET '
    || pg_catalog.array_to_string(v_assignments, ', ')
    || ' WHERE post.id = $2 AND post.is_platform_post IS TRUE AND post.merchant_id IS NULL'
    USING p_post_data, p_post_id;

  SELECT post.content, post.excerpt, post.featured_image_url,
    post.author_image_url, post.featured_image_variants::text
    INTO v_updated FROM public.blog_posts AS post WHERE post.id = p_post_id;
  v_decoded_content := public.blog_media_percent_decode(v_updated.content);
  v_decoded_excerpt := public.blog_media_percent_decode(v_updated.excerpt);
  v_decoded_featured := public.blog_media_percent_decode(v_updated.featured_image_url);
  v_decoded_author := public.blog_media_percent_decode(v_updated.author_image_url);
  v_decoded_variants := public.blog_media_percent_decode(v_updated.featured_image_variants);
  IF p_media_paths IS NOT NULL THEN
    FOREACH v_candidate IN ARRAY p_media_paths LOOP
      IF v_candidate IS NOT NULL AND (
        pg_catalog.strpos(v_decoded_content, v_candidate) > 0
        OR pg_catalog.strpos(v_decoded_excerpt, v_candidate) > 0
        OR pg_catalog.strpos(v_decoded_featured, v_candidate) > 0
        OR pg_catalog.strpos(v_decoded_author, v_candidate) > 0
        OR pg_catalog.strpos(v_decoded_variants, v_candidate) > 0
      ) THEN
        v_live := v_live || v_candidate;
      END IF;
    END LOOP;
  END IF;

  SELECT pg_catalog.array_agg(registration.path) INTO v_lost
    FROM public.register_blog_media_references_v1(v_live) AS registration
   WHERE registration.status <> 'cleared';
  IF v_lost IS NOT NULL THEN
    RAISE EXCEPTION 'platform_blog_media_swept_during_save: %',
      pg_catalog.array_to_string(v_lost, ', ') USING ERRCODE = 'P0001';
  END IF;

  RETURN QUERY
  SELECT post.id, post.title, post.slug, post.content, post.excerpt,
    post.featured_image_url, post.featured_image_alt,
    post.featured_image_width, post.featured_image_height,
    post.featured_image_variants, post.category, post.tags,
    post.keywords, post.author_name, post.author_title,
    post.author_image_url, post.author_bio, post.status,
    post.seo_title, post.seo_description, post.seo_noindex,
    post.focus_keyword, post.intent, post.intent_source, post.word_count,
    post.reading_time_minutes, post.view_count, post.created_at,
    post.updated_at, post.published_at
    FROM public.blog_posts AS post WHERE post.id = p_post_id;
END;
$function$;

REVOKE ALL ON FUNCTION public.mutate_platform_blog_post_atomic(UUID, JSONB, TEXT[])
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mutate_platform_blog_post_atomic(UUID, JSONB, TEXT[])
  TO authenticated, service_role;

DROP FUNCTION IF EXISTS public.mutate_platform_blog_post_create_atomic(JSONB, TEXT[]);

CREATE FUNCTION public.mutate_platform_blog_post_create_atomic(
  p_post_data JSONB, p_media_paths TEXT[]
)
RETURNS TABLE (
  id UUID, title TEXT, slug TEXT, content TEXT, excerpt TEXT,
  featured_image_url TEXT, featured_image_alt TEXT,
  featured_image_width INTEGER, featured_image_height INTEGER,
  featured_image_variants JSONB, category TEXT, tags TEXT[], keywords TEXT[],
  author_name TEXT, author_title TEXT, author_image_url TEXT, author_bio TEXT,
  status TEXT, seo_title TEXT, seo_description TEXT, seo_noindex BOOLEAN,
  focus_keyword TEXT, intent TEXT, intent_source TEXT, word_count INTEGER,
  reading_time_minutes INTEGER, view_count INTEGER, created_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ, published_at TIMESTAMPTZ
)
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path = ''
AS $function$
DECLARE
  v_key TEXT;
  v_columns TEXT[] := '{}';
  v_values TEXT[] := '{}';
  v_post_id UUID;
  v_candidate TEXT;
  v_live TEXT[] := '{}';
  v_inserted RECORD;
  v_decoded_content TEXT;
  v_decoded_excerpt TEXT;
  v_decoded_featured TEXT;
  v_decoded_author TEXT;
  v_decoded_variants TEXT;
  v_lost TEXT[];
BEGIN
  FOR v_key IN SELECT pg_catalog.jsonb_object_keys(p_post_data) LOOP
    IF v_key IN (
      'title', 'slug', 'content', 'excerpt', 'featured_image_url',
      'featured_image_alt', 'intent', 'intent_source', 'category',
      'author_name', 'author_title', 'author_image_url', 'author_bio',
      'status', 'seo_title', 'seo_description', 'focus_keyword'
    ) THEN
      v_columns := v_columns || pg_catalog.quote_ident(v_key);
      v_values := v_values || pg_catalog.format('($1 ->> %L)', v_key);
    ELSIF v_key IN (
      'featured_image_width', 'featured_image_height', 'word_count', 'reading_time_minutes'
    ) THEN
      v_columns := v_columns || pg_catalog.quote_ident(v_key);
      v_values := v_values || pg_catalog.format('(($1 ->> %L)::integer)', v_key);
    ELSIF v_key = 'published_at' THEN
      v_columns := v_columns || pg_catalog.quote_ident(v_key);
      v_values := v_values || pg_catalog.format('(($1 ->> %L)::timestamptz)', v_key);
    ELSIF v_key = 'seo_noindex' THEN
      IF pg_catalog.jsonb_typeof(p_post_data -> v_key) NOT IN ('boolean', 'null') THEN
        RAISE EXCEPTION 'platform_blog_post_invalid_boolean: %', v_key USING ERRCODE = '22023';
      END IF;
      v_columns := v_columns || pg_catalog.quote_ident(v_key);
      v_values := v_values || pg_catalog.format('COALESCE((($1 ->> %L)::boolean), false)', v_key);
    ELSIF v_key IN ('tags', 'keywords') THEN
      v_columns := v_columns || pg_catalog.quote_ident(v_key);
      v_values := v_values || pg_catalog.format(
        '(CASE WHEN ($1 -> %L) IS NULL OR ($1 -> %L) = ''null''::jsonb'
        ' THEN NULL ELSE ARRAY(SELECT pg_catalog.jsonb_array_elements_text($1 -> %L)) END)',
        v_key, v_key, v_key);
    ELSIF v_key = 'featured_image_variants' THEN
      v_columns := v_columns || pg_catalog.quote_ident(v_key);
      v_values := v_values || pg_catalog.format('NULLIF(($1 -> %L), ''null''::jsonb)', v_key);
    ELSE
      RAISE EXCEPTION 'platform_blog_post_unknown_field: %', v_key USING ERRCODE = '22023';
    END IF;
  END LOOP;

  EXECUTE 'INSERT INTO public.blog_posts ('
    || CASE WHEN pg_catalog.array_length(v_columns, 1) IS NULL THEN ''
      ELSE pg_catalog.array_to_string(v_columns, ', ') || ', ' END
    || 'is_platform_post, merchant_id) SELECT '
    || CASE WHEN pg_catalog.array_length(v_values, 1) IS NULL THEN ''
      ELSE pg_catalog.array_to_string(v_values, ', ') || ', ' END
    || 'TRUE, NULL RETURNING id'
    INTO v_post_id USING p_post_data;

  SELECT post.content, post.excerpt, post.featured_image_url,
    post.author_image_url, post.featured_image_variants::text
    INTO v_inserted FROM public.blog_posts AS post WHERE post.id = v_post_id;
  v_decoded_content := public.blog_media_percent_decode(v_inserted.content);
  v_decoded_excerpt := public.blog_media_percent_decode(v_inserted.excerpt);
  v_decoded_featured := public.blog_media_percent_decode(v_inserted.featured_image_url);
  v_decoded_author := public.blog_media_percent_decode(v_inserted.author_image_url);
  v_decoded_variants := public.blog_media_percent_decode(v_inserted.featured_image_variants);
  IF p_media_paths IS NOT NULL THEN
    FOREACH v_candidate IN ARRAY p_media_paths LOOP
      IF v_candidate IS NOT NULL AND (
        pg_catalog.strpos(v_decoded_content, v_candidate) > 0
        OR pg_catalog.strpos(v_decoded_excerpt, v_candidate) > 0
        OR pg_catalog.strpos(v_decoded_featured, v_candidate) > 0
        OR pg_catalog.strpos(v_decoded_author, v_candidate) > 0
        OR pg_catalog.strpos(v_decoded_variants, v_candidate) > 0
      ) THEN
        v_live := v_live || v_candidate;
      END IF;
    END LOOP;
  END IF;

  SELECT pg_catalog.array_agg(registration.path) INTO v_lost
    FROM public.register_blog_media_references_v1(v_live) AS registration
   WHERE registration.status <> 'cleared';
  IF v_lost IS NOT NULL THEN
    RAISE EXCEPTION 'platform_blog_media_swept_during_save: %',
      pg_catalog.array_to_string(v_lost, ', ') USING ERRCODE = 'P0001';
  END IF;

  RETURN QUERY
  SELECT post.id, post.title, post.slug, post.content, post.excerpt,
    post.featured_image_url, post.featured_image_alt,
    post.featured_image_width, post.featured_image_height,
    post.featured_image_variants, post.category, post.tags,
    post.keywords, post.author_name, post.author_title,
    post.author_image_url, post.author_bio, post.status,
    post.seo_title, post.seo_description, post.seo_noindex,
    post.focus_keyword, post.intent, post.intent_source, post.word_count,
    post.reading_time_minutes, post.view_count, post.created_at,
    post.updated_at, post.published_at
    FROM public.blog_posts AS post WHERE post.id = v_post_id;
END;
$function$;

REVOKE ALL ON FUNCTION public.mutate_platform_blog_post_create_atomic(JSONB, TEXT[])
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mutate_platform_blog_post_create_atomic(JSONB, TEXT[])
  TO authenticated, service_role;

COMMIT;
