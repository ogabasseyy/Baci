-- Allow new template banners only. No update, delete or private draft grant.
CREATE POLICY "Builder editors can add template banners"
ON storage.objects FOR INSERT TO authenticated
WITH CHECK (
  bucket_id = 'media'
  AND metadata->>'mimetype' = 'image/webp'
  AND CASE WHEN name ~ '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}/builder/[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}\.webp$'
    THEN public.check_staff_permission((SELECT auth.uid()), split_part(name, '/', 1)::uuid, 'builder', 'edit')
    ELSE false END
);
