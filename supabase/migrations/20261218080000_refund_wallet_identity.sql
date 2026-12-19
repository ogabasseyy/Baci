-- Require the verified PiggyVest customer and original wallet proof.
create or replace function piggyvest_primary.refund_account(scope jsonb, cmd jsonb)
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
  -- One attempt for one BVN, regardless of the provider's phone formatting.
  if intent.provider_customer_id = cmd->>'providerId'
     and intent.request_fingerprint in (
       cmd->>'current',cmd->>'legacy',
       cmd->>'localCurrent',cmd->>'localLegacy',
       cmd->>'internationalCurrent',cmd->>'internationalLegacy'
     ) then
    insert into piggyvest_primary.refund_accounts(intent_id,state,account_digest,event_digest,tail,bank)
    values(intent.id,'pending',cmd->>'account',cmd->>'match',cmd->>'tail',cmd->>'bank');
    delete from piggyvest_primary.refund_attempts where intent_id=intent.id;
    return '{"state":"claimed"}';
  end if;
  insert into piggyvest_primary.refund_attempts as a(intent_id,failures) values(intent.id,1)
    on conflict(intent_id) do update set failures=a.failures+1;
  return '{"state":"review"}';
end $$;
