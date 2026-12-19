-- Isolated PostgreSQL fixture with the original primary onboarding migration.
begin;
do $$
declare
 m uuid:=gen_random_uuid(); c uuid:=gen_random_uuid(); u uuid:=gen_random_uuid(); i uuid:=gen_random_uuid();
 s jsonb:=jsonb_build_object('merchantId',m,'customerId',c,'userId',u,'integrationId',i,'businessId','shop','environment','staging');
 claim jsonb:=jsonb_build_object('action','claim','providerId','provider','current',repeat('a',64),'legacy',repeat('b',64),
 'account',repeat('c',64),'tail','789','match',repeat('d',64),'bank','007');
 e jsonb:=jsonb_build_object('customer','CUS_abc','match',repeat('d',64),'state','verified','integrationId',i,'environment','staging');
begin
 insert into public.merchants(id) values(m);
 insert into public.customers(id,user_id,merchant_id) values(c,u,m);
 insert into piggyvest_primary.integrations values(i,m,'shop','staging',session_user,true);
 insert into piggyvest_primary.onboarding_intents(integration_id,merchant_id,customer_id,user_id,request_fingerprint,state,provider_customer_id,provider_wallet_id)
 values(i,m,c,u,repeat('a',64),'verified','provider','wallet');
 assert piggyvest_primary.refund_account(s,claim||'{"current":"wrong"}')->>'state'='review';
 assert piggyvest_primary.refund_account(s,claim||'{"providerId":"different"}')->>'state'='review';
 assert piggyvest_primary.refund_account(s,claim||jsonb_build_object('current','wrong','localLegacy',repeat('a',64)))->>'state'='claimed';
 assert piggyvest_primary.refund_account(s,claim)->>'state'='pending';
 assert piggyvest_primary.refund_account(s,'{"action":"bind","customer":"CUS_abc"}')->>'state'='bound';
 assert not piggyvest_primary.refund_event(e||'{"match":"wrong"}');
 assert not piggyvest_primary.refund_event(e||'{"environment":"production"}');
 assert piggyvest_primary.refund_event(e);
 assert not piggyvest_primary.refund_event(e||'{"state":"failed"}');
 assert piggyvest_primary.refund_account(s,claim)='{"state":"verified","tail":"789"}'::jsonb;
 delete from piggyvest_primary.refund_accounts;
 for attempt in 1..3 loop
   assert piggyvest_primary.refund_account(s,claim||'{"current":"wrong"}')->>'state'='review';
 end loop;
 assert piggyvest_primary.refund_account(s,claim)->>'state'='review';
end $$;
rollback;
