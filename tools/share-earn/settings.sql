-- Disposable fixture only. Stub the existing product editor permission.
begin;
create or replace function public.check_staff_permission(uuid,uuid,text,text)
returns boolean language sql as $$ select $1=$2 and $3='products' and $4='edit' $$;
do $$
declare
 m uuid:=gen_random_uuid(); p uuid:=gen_random_uuid(); g uuid:=gen_random_uuid();
begin
 insert into merchants values(m,'ogabassey');
 insert into products values(p,m,'Phone',100000,30000,'active',false,false),(g,m,'Case',5000,2000,'active',false,false);
 perform set_config('request.jwt.claim.sub',gen_random_uuid()::text,true);
 begin
   perform public.share_gift_settings(p);
   raise exception 'unauthorized read';
 exception when insufficient_privilege then null; end;
 perform set_config('request.jwt.claim.sub',m::text,true);
 assert public.share_gift_settings(p)->>'percent'='10';
 assert jsonb_array_length(public.share_gift_settings(p)->'options')=1;
 perform public.share_gift_settings(p,'save',g,12.5,70000);
 assert not exists(select from private.share_offers where product_id=p);
 update private.share_gifts set direct_cost=3000 where product_id=p;
 perform public.share_gift_settings(p,'save',g,12.5,65000);
 assert exists(select from private.share_offers where product_id=p and rate=0.125 and direct_cost=3000);
 begin
   perform public.share_gift_settings(p,'save',p,10,1);
   raise exception 'self gift';
 exception when invalid_parameter_value then null; end;
 begin
   perform public.share_gift_settings(p,'save',g,101,1);
   raise exception 'invalid rate';
 exception when invalid_parameter_value then null; end;
 perform public.share_gift_settings(p,'disable');
 assert not exists(select from private.share_offers where product_id=p);
 perform public.share_gift_settings(p,'save',g,10,1);
 assert exists(select from private.share_gifts where product_id=p and direct_cost=3000);
end $$;
rollback;
