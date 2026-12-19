-- Isolated test database only. Requires the onboarding, inflow and refund
-- migrations, with minimal merchants/customers tables as in refund-account.sql.
-- Stub the PIN consumer inside the rollback so a real proof is never required.
begin;
create or replace function wallet_pin_private.consume_wallet_pin_proof(
  p_customer_id uuid,p_merchant_id uuid,p_purpose text,p_amount_kobo bigint,
  p_idempotency_key_sha256 text,p_proof text
) returns text language sql as $stub$
 select case when $3='bank_refund' and $4=150000 and $6='ok'
   then 'consumed' else 'invalid' end
$stub$;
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
 assert piggyvest_primary.refund_account(s,claim)->>'state'='claimed';
 assert piggyvest_primary.refund_account(s,claim)->>'state'='pending';
 assert piggyvest_primary.refund_account(s,'{"action":"bind","customer":"CUS_abc"}')->>'state'='bound';
 assert not piggyvest_primary.refund_event(e||'{"match":"wrong"}');
 assert not piggyvest_primary.refund_event(e||'{"environment":"production"}');
 assert piggyvest_primary.refund_event(e);
 assert not piggyvest_primary.refund_event(e||'{"state":"failed"}');
 assert piggyvest_primary.refund_account(s,claim)='{"state":"verified","tail":"789"}'::jsonb;
 insert into piggyvest_primary.inflow_receipts(id,integration_id,intent_id,provider_transaction_id,event_id,body_digest,financial_identity)
 select u,i,id,'txn','event',repeat('a',64),'{"amountKobo":150000,"providerWalletId":"wallet","providerCustomerId":"provider","currency":"NGN"}'
 from piggyvest_primary.onboarding_intents where integration_id=i;
 claim:=jsonb_build_object('action','request','id',u);
 assert piggyvest_primary.bank_refund(s,claim)->>'state'='review';
 assert piggyvest_primary.bank_refund(s,claim)->>'state'='review';
 assert piggyvest_primary.bank_refund(s,'{"action":"list"}')->'items'->0->>'state'='review';
 update piggyvest_primary.bank_refunds set state='approved', bank_code='123', expires_at=now()+interval '1 hour' where receipt_id=u;
 claim:=claim||jsonb_build_object('action','claim','bankCode','123','bankName','Test Bank','account',repeat('c',64),'proof','ok');
 assert piggyvest_primary.bank_refund(s,claim||'{"account":"x"}')->>'state'='blocked';
 assert piggyvest_primary.bank_refund(s,claim||'{"proof":"bad"}')->>'state'='blocked';
 assert piggyvest_primary.bank_refund(s,claim)->>'state'='claimed';
 assert piggyvest_primary.bank_refund(s,claim)->>'state'='processing';
 assert piggyvest_primary.bank_refund(s,claim||'{"action":"paid"}')->>'state'='paid';
 assert piggyvest_primary.bank_refund(s,claim)->>'state'='paid';
end $$;
rollback;
