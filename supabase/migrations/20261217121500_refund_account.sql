-- Only the primary wallet's restricted executor can use these operations.
-- Store commitments, never a BVN or a complete bank account.
create table piggyvest_primary.refund_accounts (
  intent_id uuid primary key references piggyvest_primary.onboarding_intents(id) on delete cascade,
  state text not null check (state in ('pending','failed','verified')),
  account_digest text not null check (account_digest ~ '^[0-9a-f]{64}$'),
  event_digest text not null check (event_digest ~ '^[0-9a-f]{64}$'),
  tail text not null check (tail ~ '^[0-9]{3}$'),
  bank text not null check (bank ~ '^[A-Za-z0-9]{2,12}$'),
  customer_code text unique check (customer_code ~ '^CUS_[A-Za-z0-9]+$'),
  created_at timestamptz not null default now(),
  resolved_at timestamptz
);
alter table piggyvest_primary.refund_accounts enable row level security;
revoke all on piggyvest_primary.refund_accounts from public,anon,authenticated,service_role,piggyvest_primary_provisioner;

-- Bound identity guesses across browsers and source IPs.
create table piggyvest_primary.refund_attempts (
  intent_id uuid primary key references piggyvest_primary.onboarding_intents(id) on delete cascade,
  failures integer not null default 0,
  started_at timestamptz not null default now()
);
alter table piggyvest_primary.refund_attempts enable row level security;
revoke all on piggyvest_primary.refund_attempts from public,anon,authenticated,service_role,piggyvest_primary_provisioner;

create function piggyvest_primary.refund_account(scope jsonb, cmd jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare
  intent piggyvest_primary.onboarding_intents%rowtype;
  registration piggyvest_primary.refund_accounts%rowtype;
begin
  perform piggyvest_primary.assert_onboarding_scope(scope);
  select i.* into intent from piggyvest_primary.onboarding_intents i
    join public.customers c on c.id=i.customer_id and c.deleted_at is null
    where i.integration_id=(scope->>'integrationId')::uuid and i.merchant_id=(scope->>'merchantId')::uuid
      and i.customer_id=(scope->>'customerId')::uuid and i.user_id=(scope->>'userId')::uuid
      and i.state='verified' for update of i;
  if not found then return '{"state":"disabled"}'; end if;
  select * into registration from piggyvest_primary.refund_accounts where intent_id=intent.id;
  if found then
    if cmd->>'action'='bind' and registration.state='pending' and registration.customer_code is null
      and cmd->>'customer' is not null then
      update piggyvest_primary.refund_accounts set customer_code=cmd->>'customer' where intent_id=intent.id;
      return '{"state":"bound"}';
    end if;
    return jsonb_build_object('state',registration.state,'tail',registration.tail);
  end if;
  if cmd->>'action'='read' then return '{"state":"available"}'; end if;
  if cmd->>'action' is distinct from 'claim' then return '{"state":"review"}'; end if;
  delete from piggyvest_primary.refund_attempts where intent_id=intent.id and started_at<=now()-interval '1 hour';
  if exists(select from piggyvest_primary.refund_attempts where intent_id=intent.id and failures>=3) then
    return '{"state":"review"}';
  end if;
  if intent.request_fingerprint in (cmd->>'current',cmd->>'legacy') then
    insert into piggyvest_primary.refund_accounts(intent_id,state,account_digest,event_digest,tail,bank)
    values(intent.id,'pending',cmd->>'account',cmd->>'match',cmd->>'tail',cmd->>'bank');
    delete from piggyvest_primary.refund_attempts where intent_id=intent.id;
    return '{"state":"claimed"}';
  end if;
  insert into piggyvest_primary.refund_attempts as a(intent_id,failures) values(intent.id,1)
    on conflict(intent_id) do update set failures=a.failures+1;
  return '{"state":"review"}';
end $$;

create function piggyvest_primary.refund_event(e jsonb) returns boolean
language plpgsql security definer set search_path=pg_catalog as $$
begin
  update piggyvest_primary.refund_accounts r set state=e->>'state',resolved_at=now()
    from piggyvest_primary.onboarding_intents i
    join piggyvest_primary.integrations a on a.id=i.integration_id and a.merchant_id=i.merchant_id
    join public.customers c on c.id=i.customer_id and c.user_id=i.user_id and c.merchant_id=i.merchant_id
    where a.executor_login=session_user and a.enabled and a.environment=e->>'environment'
      and a.id=(e->>'integrationId')::uuid and i.state='verified' and c.deleted_at is null
      and r.intent_id=i.id and r.state='pending' and r.customer_code=e->>'customer'
      and r.event_digest=e->>'match' and e->>'state' in ('verified','failed');
  return found;
end $$;
revoke all on function piggyvest_primary.refund_account(jsonb,jsonb),piggyvest_primary.refund_event(jsonb) from public,anon,authenticated,service_role;
grant execute on function piggyvest_primary.refund_account(jsonb,jsonb),piggyvest_primary.refund_event(jsonb) to piggyvest_primary_provisioner;
