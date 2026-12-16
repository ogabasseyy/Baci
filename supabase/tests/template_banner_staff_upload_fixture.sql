-- Standalone disposable PostgreSQL only. Run from the repo root with psql -v ON_ERROR_STOP=1.
BEGIN;
create schema storage;create schema auth;
create role authenticated;
create table storage.objects(name text,bucket_id text,metadata jsonb);
alter table storage.objects enable row level security;
grant usage on schema storage,auth to authenticated;
grant insert on storage.objects to authenticated;
create function auth.uid() returns uuid language sql as $$ select '00000000-0000-4000-8000-000000000001'::uuid $$;
create function auth.role() returns text language sql as $$ select 'authenticated'::text $$;
create table merchants(id uuid,user_id uuid);
create table staff_members(id uuid,user_id uuid,merchant_id uuid,status text);
insert into staff_members values(gen_random_uuid(),auth.uid(),'00000000-0000-4000-8000-000000000002','active');
create function get_staff_permissions(uuid) returns jsonb language sql as $$ select '{"builder":{"edit":true}}'::jsonb $$;
\i supabase/migrations/20260705143000_align_staff_permission_all_grants.sql
\i supabase/migrations/20261216183000_template_banner_staff_upload.sql
set role authenticated;
do $$
declare prefix text:='00000000-0000-4000-8000-000000000002/builder/'; file text:=gen_random_uuid()::text||'.webp'; row record;
begin
insert into storage.objects values(prefix||file,'media','{"mimetype":"image/webp"}');
for row in select * from (values ('media',replace(prefix,'002/','003/')||file,'image/webp'),('media',prefix||file,'text/html'),('private',prefix||file,'image/webp'),('media',prefix||'extra/'||file,'image/webp'),('media','other/'||file,'image/webp')) v(bucket,path,mime) loop
begin
insert into storage.objects values(row.path,row.bucket,jsonb_build_object('mimetype',row.mime));
raise exception 'unexpected grant';
exception when insufficient_privilege then null;end;
end loop;end $$;
ROLLBACK;
