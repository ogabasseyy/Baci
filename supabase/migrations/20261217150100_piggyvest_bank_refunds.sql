begin;
insert into wallet_pin_private.proof_purposes(purpose) values ('bank_refund') on conflict do nothing;

-- Only a reviewer can approve unused principal and map the verified bank
-- to PiggyVest's bank list. No table access for the application login.
create table piggyvest_primary.bank_refunds(
 receipt_id uuid primary key references piggyvest_primary.inflow_receipts(id),
 account_digest text not null,
 state text not null default 'review' check(state in ('review','approved','processing','paid','failed','declined')),
 bank_code text check(bank_code ~ '^[A-Za-z0-9]{2,20}$'),
 bank_name text,
 created_at timestamptz not null default now(),
 expires_at timestamptz,
 submitted_at timestamptz,
 resolved_at timestamptz,
 check(state <> 'approved' or (bank_code is not null and expires_at is not null))
);
alter table piggyvest_primary.bank_refunds enable row level security;
revoke all on piggyvest_primary.bank_refunds from public,anon,authenticated,service_role,piggyvest_primary_provisioner;

create function piggyvest_primary.bank_refund(scope jsonb,cmd jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare
 owner_intent piggyvest_primary.onboarding_intents%rowtype;
 acct piggyvest_primary.refund_accounts%rowtype;
 payment piggyvest_primary.bank_refunds%rowtype;
 receipt uuid;
 amount bigint;
 act text:=cmd->>'action';
begin
 perform piggyvest_primary.assert_onboarding_scope(scope);
 if scope->>'environment' is distinct from 'staging' then return '{"state":"blocked"}'; end if;
 select i.* into owner_intent from piggyvest_primary.onboarding_intents i
 join public.customers c on c.id=i.customer_id and c.user_id=i.user_id and c.merchant_id=i.merchant_id and c.deleted_at is null
 where i.integration_id=(scope->>'integrationId')::uuid and i.merchant_id=(scope->>'merchantId')::uuid
 and i.customer_id=(scope->>'customerId')::uuid and i.user_id=(scope->>'userId')::uuid
 and i.state='verified' for update of i;
 select * into acct from piggyvest_primary.refund_accounts where intent_id=owner_intent.id and state='verified' for share;
 if not found then return '{"state":"blocked"}'; end if;
 if act='list' then
   return jsonb_build_object('items',coalesce((select jsonb_agg(item order by priority,stamp desc) from (
     select jsonb_build_object('id',r.id,'amount',(r.financial_identity->>'amountKobo')::bigint,
       'date',to_char(r.created_at at time zone 'Africa/Lagos','YYYY-MM-DD'),
       'state',case when p.state='approved' and p.expires_at<=now() then 'review' else coalesce(p.state,'available') end) item,
       case when p.state in ('approved','processing','review') then 0 else 1 end priority,r.created_at stamp
     from piggyvest_primary.inflow_receipts r left join piggyvest_primary.bank_refunds p on p.receipt_id=r.id
     where r.intent_id=owner_intent.id and r.integration_id=owner_intent.integration_id
       and r.wallet_transaction_id is null and not (r.financial_identity ? 'custodyKind')
       and r.financial_identity->>'currency'='NGN' and r.financial_identity->>'providerWalletId'=owner_intent.provider_wallet_id
       and r.financial_identity->>'providerCustomerId'=owner_intent.provider_customer_id
     order by priority,stamp desc limit 20) entries),'[]'::jsonb));
 end if;
 receipt:=(cmd->>'id')::uuid;
 select (r.financial_identity->>'amountKobo')::bigint into amount from piggyvest_primary.inflow_receipts r
 where r.id=receipt and r.intent_id=owner_intent.id and r.integration_id=owner_intent.integration_id
 and r.wallet_transaction_id is null and not (r.financial_identity ? 'custodyKind')
 and r.financial_identity->>'currency'='NGN' and r.financial_identity->>'providerWalletId'=owner_intent.provider_wallet_id
 and r.financial_identity->>'providerCustomerId'=owner_intent.provider_customer_id;
 if amount is null or amount not between 1 and 9999999999 then return '{"state":"blocked"}'; end if;
 if act='request' then
   insert into piggyvest_primary.bank_refunds(receipt_id,account_digest) values(receipt,acct.account_digest)
   on conflict do nothing;
 end if;
 select * into payment from piggyvest_primary.bank_refunds where receipt_id=receipt and account_digest=acct.account_digest for update;
 if not found then return '{"state":"blocked"}'; end if;
 if payment.state='approved' and payment.expires_at<=clock_timestamp() then return '{"state":"review"}'; end if;
 if act='read' and payment.state in ('approved','processing') then
   return jsonb_build_object('state',payment.state,'bank',acct.bank,'bankCode',payment.bank_code,
     'bankName',payment.bank_name,'digest',acct.account_digest,'amount',amount,
     'wallet',owner_intent.provider_wallet_id,'customer',owner_intent.provider_customer_id);
 end if;
 if act='claim' and payment.state='approved' then
   if payment.bank_code is distinct from cmd->>'bankCode' or acct.account_digest is distinct from cmd->>'account'
     or nullif(cmd->>'bankName','') is null then return '{"state":"blocked"}'; end if;
   if wallet_pin_private.consume_wallet_pin_proof(owner_intent.customer_id,owner_intent.merchant_id,'bank_refund',amount,
     encode(sha256(convert_to('refund:'||receipt::text,'UTF8')),'hex'),cmd->>'proof') is distinct from 'consumed'
     then return '{"state":"blocked"}'; end if;
   update piggyvest_primary.bank_refunds set state='processing',submitted_at=clock_timestamp(),bank_name=cmd->>'bankName' where receipt_id=receipt;
   return '{"state":"claimed"}';
 end if;
 if act in ('paid','failed') and payment.state='processing' then
   update piggyvest_primary.bank_refunds set state=act,resolved_at=clock_timestamp() where receipt_id=receipt;
   return jsonb_build_object('state',act);
 end if;
 return jsonb_build_object('state',payment.state);
end $$;
revoke all on function piggyvest_primary.bank_refund(jsonb,jsonb) from public,anon,authenticated,service_role;
grant execute on function piggyvest_primary.bank_refund(jsonb,jsonb) to piggyvest_primary_provisioner;
commit;
