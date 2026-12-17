-- Run only on the disposable fixture database.
begin;
do $$
declare
 m uuid:=gen_random_uuid(); c uuid:=gen_random_uuid(); u uuid:=gen_random_uuid();
 p uuid:=gen_random_uuid(); g uuid:=gen_random_uuid(); o uuid:=gen_random_uuid();
 o2 uuid:=gen_random_uuid();
 owner_id uuid:=gen_random_uuid(); i uuid:=gen_random_uuid(); s jsonb; cmd jsonb; item jsonb; intent uuid;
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
 insert into orders values(o,m,(select id from customers where user_id=auth.uid()),'bob@example.test',null,'Share & Earn @ADA','online_store',0,null,'paid','delivered',now(),'100000','test');
 insert into order_items(order_id,product_id,price,quantity) values(o,p,100000,1);
 set constraints all immediate;
 assert (select count(*) from order_items where order_id=o and price=0 and product_id=g)=1;
 perform set_config('request.jwt.claim.sub',u::text,true);
 assert (public.share_account(m)->>'pending')::numeric=6500;
 update orders set delivered_at=now()-interval '14 days' where id=o;
 assert (public.share_account(m)->>'available')::numeric=6500;
 assert not public.request_order_refund(m,'test','other');
 perform set_config('request.jwt.claim.sub',(select user_id::text from customers where email='bob@example.test'),true);
 assert public.request_order_refund(m,'test','other');
 assert public.request_order_refund(m,'test','other');
 assert (select count(*) from return_requests where order_id=o)=1;
 perform set_config('request.jwt.claim.sub',u::text,true);
 assert (public.share_account(m)->>'available')::numeric=0;
 assert (public.share_account(m)->>'held')::numeric=6500;
 -- Only an explicit zero denotes a no-refund repair or replacement.
 update return_requests set status='completed',refund_amount=null;
 assert (public.share_account(m)->>'held')::numeric=6500, 'unresolved completed return';
 update return_requests set refund_amount=-10000;
 assert (public.share_account(m)->>'held')::numeric=6500, 'negative refund inflated commission';
 update return_requests set refund_amount=0;
 assert (public.share_account(m)->>'available')::numeric=6500;
 update return_requests set status='refunded',refund_amount=64999.99;
 assert (public.share_account(m)->>'gifts')::integer=0, 'zero-kobo line still eligible';
 update return_requests set status='refunded',refund_amount=10000;
 insert into orders values(o2,m,(select id from customers where email='bob@example.test'),'bob@example.test',null,null,'online_store',0,null,'paid','delivered',now()-interval '15 days',100000,'second');
 insert into private.share_commissions(order_id,merchant_id,handle,gift_id,profit,rate)
 values(o2,m,'ADA',g,10000,0.10);
 assert (public.share_account(m,'request')->>'requested')::numeric=6500;
 assert (public.share_account(m)->>'available')::numeric=0;
 begin
   perform public.share_account(m,'request');
   raise exception 'second request accepted';
 exception when raise_exception then
   if sqlerrm <> 'commission_minimum' then raise; end if;
 end;
 update merchants set user_id=owner_id where id=m;
 insert into piggyvest_primary.integrations values(i,m,'shop','staging',session_user,true);
 insert into piggyvest_primary.onboarding_intents(integration_id,merchant_id,customer_id,user_id,request_fingerprint,state,provider_customer_id,provider_wallet_id)
 values(i,m,c,u,repeat('a',64),'verified','provider','wallet') returning id into intent;
 insert into piggyvest_primary.refund_accounts(intent_id,state,account_digest,event_digest,bank,tail)
 values(intent,'verified',repeat('b',64),repeat('c',64),'007','789');
 s:=jsonb_build_object('merchantId',m,'integrationId',i,'businessId','shop','environment','staging','userId',owner_id);
 begin
   perform piggyvest_primary.commission_admin(s||jsonb_build_object('userId',u),'{"action":"list"}');
   raise exception 'customer accessed admin';
 exception when insufficient_privilege then null; end;
 item:=piggyvest_primary.commission_admin(s,'{"action":"list"}')->'items'->0;
 assert item->>'state'='requested' and item->>'amount'='650000' and jsonb_array_length(item->'orders')=2 and item->>'tail' is null;
 cmd:=jsonb_build_object('id',item->>'id','action','claim','amount',650000,'digest',repeat('b',64),'source','business','bankName','Bank');
 assert piggyvest_primary.commission_admin(s,cmd)->>'state'='blocked';
 assert piggyvest_primary.commission_destination(s||jsonb_build_object('userId',u,'customerId',c),jsonb_build_object('digest',repeat('c',64),'sealed',repeat('z',72)))->>'ready'='false';
 assert piggyvest_primary.commission_destination(s||jsonb_build_object('userId',u,'customerId',c),jsonb_build_object('digest',repeat('b',64),'sealed',repeat('z',72)))->>'ready'='true';
 assert piggyvest_primary.commission_admin(s,cmd||'{"amount":1}')->>'state'='blocked';
 update return_requests set status='pending';
 assert piggyvest_primary.commission_admin(s,cmd)->>'state'='blocked';
 update return_requests set status='refunded';
 assert piggyvest_primary.commission_admin(s,cmd)->>'state'='claimed';
 assert piggyvest_primary.commission_admin(s,cmd)->>'state'='blocked';
 assert piggyvest_primary.commission_admin(s,cmd||'{"action":"reject"}')->>'state'='blocked';
 assert piggyvest_primary.commission_admin(s,cmd||'{"action":"paid"}')->>'state'='paid';
 assert (public.share_account(m)->>'paid')::numeric=6500;
 assert piggyvest_primary.commission_admin(s,cmd||'{"action":"paid"}')->>'state'='blocked';
 -- Rejection releases only its own eligible lines.
 o:=gen_random_uuid();
 insert into orders values(o,m,(select id from customers where email='bob@example.test'),'bob@example.test',null,null,'online_store',0,null,'paid','delivered',now()-interval '15 days',100000,'third');
 insert into private.share_commissions(order_id,merchant_id,handle,gift_id,profit,rate)
 values(o,m,'ADA',g,55000,0.10);
 update private.share_commissions set requested_at=clock_timestamp() where order_id=o;
 item:=piggyvest_primary.commission_admin(s,'{"action":"list"}')->'items'->0;
 assert piggyvest_primary.commission_admin(s,jsonb_build_object('id',item->>'id','action','reject'))->>'state'='rejected';
 assert (public.share_account(m)->>'available')::numeric=5500;
end $$;
rollback;
