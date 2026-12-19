-- Run only on the disposable fixture database.
begin;
do $$
declare
 m uuid:=gen_random_uuid(); c uuid:=gen_random_uuid(); u uuid:=gen_random_uuid();
 p uuid:=gen_random_uuid(); g uuid:=gen_random_uuid(); o uuid:=gen_random_uuid();
begin
 perform set_config('request.jwt.claim.sub',u::text,true);
 insert into merchants values(m,'ogabassey');
 insert into customers values(c,m,u,'ada@example.test','08000000000');
 insert into products values(p,m,'Phone',100000,30000,'active',false,false),(g,m,'Case',5000,2000,'active',false,false);
 insert into private.share_gifts(merchant_id,product_id,gift_id,direct_cost) values(m,p,g,3000);
 assert public.share_account(m,'claim','ada')->>'handle'='ADA';
 assert public.share_gift(m,'ADA',array[p]) is null;
 perform set_config('request.jwt.claim.sub',gen_random_uuid()::text,true);
 assert public.share_gift(m,'ADA',array[p])='Case';
 perform set_config('test.blocked_product',g::text,true);
 assert not public.share_gift_pod_eligible(m,array[p],100000,'NGN');
 perform set_config('test.blocked_product',gen_random_uuid()::text,true);
 assert public.share_gift_pod_eligible(m,array[p],100000,'NGN');
 assert public.share_gift(gen_random_uuid(),'ADA',array[p]) is null;
 assert public.share_account(m) is null;
 begin
   insert into orders values(gen_random_uuid(),m,c,'ada@example.test',null,'Share & Earn @ADA','online_store',0,null,'paid','delivered',now(),100000,'self');
   set constraints all immediate;
   raise exception 'self referral accepted';
 exception when raise_exception then
   if sqlerrm <> 'discount_code_not_eligible' then raise; end if;
 end;
 insert into customers values(gen_random_uuid(),m,auth.uid(),'bob@example.test',null);
 insert into orders values(o,m,(select id from customers where user_id=auth.uid()),'bob@example.test',null,'Share & Earn @ADA','online_store',0,null,'paid','shipped',null,'100000','test');
 insert into order_items(order_id,product_id,price,quantity) values(o,p,100000,1);
 set constraints all immediate;
 assert (select count(*) from order_items where order_id=o and price=0 and product_id=g)=1;
 perform set_config('request.jwt.claim.sub',u::text,true);
 update orders set shipping_status='delivered' where id=o;
 assert (select delivered_at=now() from orders where id=o), 'missing manual delivery time';
 assert (public.share_account(m)->>'pending')::numeric=6500;
 update orders set delivered_at=now()-interval '14 days' where id=o;
 update orders set shipping_status='delivered' where id=o;
 assert (public.share_account(m)->>'available')::numeric=6500;
 begin
   delete from products where id=g;
   assert not exists(select from private.share_gifts where merchant_id=m);
   assert exists(select from private.share_commissions where order_id=o and gift_id is null);
   assert (public.share_account(m)->>'available')::numeric=6500;
   insert into products values(g,m,'Case',5000,2000,'active',false,false);
   insert into private.share_gifts(merchant_id,product_id,gift_id,direct_cost) values(m,p,g,3000);
   delete from products where id=p;
   assert not exists(select from private.share_gifts where merchant_id=m);
   raise exception sqlstate 'P1234' using message='restore catalog for remaining tests';
 exception when sqlstate 'P1234' then null;
 end;
 assert not public.request_order_refund(m,'test','other');
 perform set_config('request.jwt.claim.sub',(select user_id::text from customers where email='bob@example.test'),true);
 assert public.request_order_refund(m,'test','other');
 assert public.request_order_refund(m,'test','other');
 assert (select count(*) from return_requests where order_id=o)=1;
 perform set_config('request.jwt.claim.sub',u::text,true);
 assert (public.share_account(m)->>'available')::numeric=0;
 assert (public.share_account(m)->>'held')::numeric=6500;
 update return_requests set status='refunded',refund_amount=10000;
 assert (public.share_account(m,'request')->>'requested')::numeric=5500;
 assert (public.share_account(m)->>'available')::numeric=0;
 begin
   perform public.share_account(m,'request');
   raise exception 'second request accepted';
 exception when raise_exception then
   if sqlerrm <> 'commission_minimum' then raise; end if;
 end;
 update orders set cancelled_at=now() where id=o;
 assert (public.share_account(m)->>'requested')::numeric=0;
 update orders set cancelled_at=null,payment_status='refunded' where id=o;
 assert (public.share_account(m)->>'requested')::numeric=0;
 delete from customers where id=c;
 perform set_config('request.jwt.claim.sub',gen_random_uuid()::text,true);
 assert public.share_gift(m,'ADA',array[p]) is null;
 assert exists(select from private.share_commissions where order_id=o);
end $$;
rollback;
