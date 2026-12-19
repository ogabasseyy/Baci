begin;
-- A single click sets the same requested_at on all commissions in the request.
create table private.commission_payouts(
 id uuid primary key default gen_random_uuid(),
 merchant_id uuid not null,
 handle text not null,
 requested_at timestamptz not null,
 state text not null default 'requested' check(state in ('requested','processing','paid','failed','rejected')),
 operator_id uuid, decided_at timestamptz, resolved_at timestamptz,
 source_wallet text, bank_name text, account_digest text, bank text, tail text,
 amount_kobo bigint, lines jsonb,
 unique(merchant_id,handle,requested_at),
 foreign key(merchant_id,handle) references private.share_handles
);
alter table private.commission_payouts enable row level security;
revoke all on private.commission_payouts from public,anon,authenticated,service_role,piggyvest_primary_provisioner;
alter table piggyvest_primary.refund_accounts add column payout_ciphertext text;

create function private.enqueue_commissions() returns trigger language plpgsql security definer set search_path=pg_catalog as $$
begin
 insert into private.commission_payouts(merchant_id,handle,requested_at)
 values(new.merchant_id,new.handle,new.requested_at) on conflict do nothing;
 return new;
end $$;
revoke all on function private.enqueue_commissions() from public,anon,authenticated,service_role;
create trigger commission_request after update of requested_at on private.share_commissions
 for each row when (old.requested_at is null and new.requested_at is not null)
 execute function private.enqueue_commissions();
insert into private.commission_payouts(merchant_id,handle,requested_at)
 select distinct merchant_id,handle,requested_at from private.share_commissions
 where requested_at is not null and paid_reference is null on conflict do nothing;

-- Only the customer can opt in, and only for the previously verified, exact account.
create function piggyvest_primary.commission_destination(scope jsonb,cmd jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare a piggyvest_primary.refund_accounts%rowtype;
begin
 perform piggyvest_primary.assert_onboarding_scope(scope);
 select r.* into a from piggyvest_primary.refund_accounts r
 join piggyvest_primary.onboarding_intents i on i.id=r.intent_id
 join public.customers c on c.id=i.customer_id and c.deleted_at is null
 where i.customer_id=(scope->>'customerId')::uuid and i.user_id=(scope->>'userId')::uuid
 and i.integration_id=(scope->>'integrationId')::uuid and i.merchant_id=(scope->>'merchantId')::uuid
 and i.state='verified' and r.state='verified' for update of r;
 if not found then return '{}'; end if;
 if cmd->>'digest'=a.account_digest and length(cmd->>'sealed') between 50 and 256 and a.payout_ciphertext is null then
   update piggyvest_primary.refund_accounts set payout_ciphertext=cmd->>'sealed' where intent_id=a.intent_id;
   return '{"ready":true}';
 end if;
 return jsonb_build_object('bank',a.bank,'ready',a.payout_ciphertext is not null);
end $$;

create function piggyvest_primary.commission_admin(scope jsonb,cmd jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare
 m uuid:=(scope->>'merchantId')::uuid;
 actor uuid:=(scope->>'userId')::uuid;
 integration uuid:=(scope->>'integrationId')::uuid;
 act text:=cmd->>'action';
 p private.commission_payouts%rowtype;
 a piggyvest_primary.refund_accounts%rowtype;
 h private.share_handles%rowtype;
 total bigint; snapshot jsonb; eligible boolean; n integer;
begin
 perform 1 from piggyvest_primary.integrations i join public.merchants b on b.id=i.merchant_id
 where i.id=integration and i.merchant_id=m and i.environment=scope->>'environment'
 and i.business_id=scope->>'businessId' and i.enabled and i.executor_login=session_user and b.user_id=actor
 for share of i,b;
 if not found then raise insufficient_privilege; end if;
 if act='list' then
  return jsonb_build_object('items',coalesce((select jsonb_agg(item order by priority,stamp desc) from (
   select case when q.state in ('processing','requested') then 0 else 1 end priority,q.requested_at stamp,
    jsonb_build_object('id',q.id,'handle',q.handle,'name',concat_ws(' ',c.first_name,c.last_name),
      'requestedAt',q.requested_at,'amount',coalesce(q.amount_kobo,x.amount,0),
      'orders',coalesce(q.lines,x.lines,'[]'::jsonb),
      'tail',coalesce(q.tail,case when r.payout_ciphertext is not null then r.tail end),
      'bank',coalesce(q.bank,r.bank),
      'state',case when q.state='requested' and (x.ok is not true or x.amount<500000) then 'held' else q.state end) item
   from private.commission_payouts q
   join private.share_handles sh on sh.merchant_id=q.merchant_id and sh.handle=q.handle
   left join public.customers c on c.id=sh.customer_id and c.user_id=sh.user_id and c.merchant_id=m and c.deleted_at is null
   left join piggyvest_primary.onboarding_intents i on i.customer_id=c.id and i.user_id=c.user_id and i.integration_id=integration and i.state='verified'
   left join piggyvest_primary.refund_accounts r on r.intent_id=i.id and r.state='verified'
   left join lateral (
     select sum(v.amount*100)::bigint amount,bool_and(v.state='requested' and v.amount>0) ok,
      jsonb_agg(jsonb_build_object('id',v.order_id,'number',v.order_number,'amount',(v.amount*100)::bigint) order by v.order_id) lines
     from private.share_status v where v.merchant_id=m and v.handle=q.handle and v.requested_at=q.requested_at
   ) x on q.lines is null
   where q.merchant_id=m order by priority,stamp desc limit 100
  ) queue),'[]'::jsonb));
 end if;
 select * into p from private.commission_payouts where merchant_id=m and id=(cmd->>'id')::uuid for update;
 if not found then return '{"state":"blocked"}'; end if;
 if p.state='processing' then
  if act='read' then
   return jsonb_build_object('state','processing','source',p.source_wallet,'amount',p.amount_kobo,'digest',p.account_digest,
    'bankName',p.bank_name,'bank',p.bank,'customerId',(select customer_id from private.share_handles where merchant_id=m and handle=p.handle));
  end if;
  if act not in ('paid','failed') or act is null then return '{"state":"blocked"}'; end if;
  if act='paid' then
   update private.share_commissions sc set paid_amount=(entry->>'amount')::numeric/100,
    paid_reference='commission-'||p.id::text||'/'||sc.order_id::text
   from jsonb_array_elements(p.lines) entry
   where sc.merchant_id=m and sc.handle=p.handle and sc.requested_at=p.requested_at
    and sc.order_id=(entry->>'id')::uuid and sc.paid_reference is null;
   get diagnostics n=row_count;
   if n<>jsonb_array_length(p.lines) then raise exception 'settlement mismatch'; end if;
  end if;
  update private.commission_payouts set state=act,resolved_at=clock_timestamp() where id=p.id;
  return jsonb_build_object('state',act);
 end if;
 if p.state<>'requested' then return '{"state":"blocked"}'; end if;
 select * into h from private.share_handles where merchant_id=m and handle=p.handle for update;
 perform 1 from private.share_commissions sc join public.orders o on o.id=sc.order_id and o.merchant_id=m
 where sc.merchant_id=m and sc.handle=p.handle and sc.requested_at=p.requested_at order by sc.order_id for update of sc,o;
 perform 1 from public.return_requests rr join private.share_commissions sc on sc.order_id=rr.order_id
 where rr.merchant_id=m and sc.merchant_id=m and sc.handle=p.handle and sc.requested_at=p.requested_at for share of rr;
 select sum(v.amount*100)::bigint,bool_and(v.state='requested' and v.amount>0),
  jsonb_agg(jsonb_build_object('id',v.order_id,'number',v.order_number,'amount',(v.amount*100)::bigint) order by v.order_id)
 into total,eligible,snapshot from private.share_status v where v.merchant_id=m and v.handle=p.handle and v.requested_at=p.requested_at;
 if act='reject' and snapshot is not null then
   update private.commission_payouts set state='rejected',operator_id=actor,decided_at=clock_timestamp(),amount_kobo=total,lines=snapshot where id=p.id;
   update private.share_commissions set requested_at=null where merchant_id=m and handle=p.handle and requested_at=p.requested_at and paid_reference is null;
   return '{"state":"rejected"}';
 end if;
 if eligible is not true or total<500000 then return '{"state":"blocked"}'; end if;
 select r.* into a from piggyvest_primary.refund_accounts r
 join piggyvest_primary.onboarding_intents i on i.id=r.intent_id
 join public.customers c on c.id=i.customer_id and c.user_id=i.user_id and c.merchant_id=m and c.deleted_at is null
 where i.integration_id=integration and i.merchant_id=m and i.customer_id=h.customer_id and i.user_id=h.user_id
 and i.state='verified' and r.state='verified' and r.payout_ciphertext is not null for share of r,i,c;
 if not found then return '{"state":"blocked"}'; end if;
 if act='read' then
   return jsonb_build_object('state','requested','amount',total,'customerId',h.customer_id,'bank',a.bank,'digest',a.account_digest,'sealed',a.payout_ciphertext);
 end if;
 if act='claim' and total=(cmd->>'amount')::bigint and a.account_digest=cmd->>'digest'
    and nullif(cmd->>'source','') is not null and nullif(cmd->>'bankName','') is not null then
   update private.commission_payouts set state='processing',source_wallet=cmd->>'source',operator_id=actor,
    bank_name=cmd->>'bankName',account_digest=a.account_digest,bank=a.bank,tail=a.tail,
    amount_kobo=total,lines=snapshot,decided_at=clock_timestamp() where id=p.id;
   return '{"state":"claimed"}';
 end if;
 return '{"state":"blocked"}';
end $$;
revoke all on function piggyvest_primary.commission_destination(jsonb,jsonb),piggyvest_primary.commission_admin(jsonb,jsonb) from public,anon,authenticated,service_role;
grant execute on function piggyvest_primary.commission_destination(jsonb,jsonb),piggyvest_primary.commission_admin(jsonb,jsonb) to piggyvest_primary_provisioner;
commit;
