-- Disabled until an operator configures an eligible product. No wallet credit.
create table private.share_handles (
  merchant_id uuid not null references public.merchants,
  customer_id uuid not null references public.customers,
  user_id uuid not null,
  handle text not null check (handle ~ '^[A-Z][A-Z0-9_]{2,17}$'),
  primary key (merchant_id,handle), unique(merchant_id,user_id)
);
create table private.share_gifts (
  merchant_id uuid not null references public.merchants,
  product_id uuid not null references public.products,
  gift_id uuid not null references public.products,
  direct_cost numeric not null check (direct_cost >= 0),
  minimum_profit numeric not null default 1 check (minimum_profit > 0),
  rate numeric not null default 0.10 check (rate = 0.10),
  primary key (merchant_id,product_id), check (product_id <> gift_id)
);
create table private.share_commissions (
  order_id uuid primary key references public.orders,
  merchant_id uuid not null,
  handle text not null,
  gift_id uuid not null references public.products,
  profit numeric not null check (profit > 0),
  rate numeric not null check (rate > 0 and rate <= 1),
  requested_at timestamptz,
  paid_reference text unique,
  paid_amount numeric check (paid_amount > 0),
  check ((paid_reference is null) = (paid_amount is null)),
  foreign key (merchant_id,handle) references private.share_handles
);
create index share_by_handle on private.share_commissions(merchant_id,handle);
alter table private.share_handles enable row level security;
alter table private.share_gifts enable row level security;
alter table private.share_commissions enable row level security;
revoke all on private.share_handles, private.share_gifts, private.share_commissions from public,anon,authenticated;

-- Stable choice for mixed carts. Only unlimited, simple accessories in the pilot.
create view private.share_offers as
select r.*,g.name,g.cost_price gift_cost,p.cost_price product_cost
from private.share_gifts r
join public.merchants m on m.id=r.merchant_id and m.slug='ogabassey'
join public.products g on g.id=r.gift_id and g.merchant_id=m.id
join public.products p on p.id=r.product_id and p.merchant_id=m.id
where g.status='active' and p.status='active' and g.manage_stock is not true
  and g.has_variants is not true and g.cost_price > 0 and p.cost_price > 0
  and p.price-p.cost_price-g.cost_price-r.direct_cost >= r.minimum_profit;
revoke all on private.share_offers from public,anon,authenticated;

create function public.share_gift(p_merchant uuid,p_handle text,p_products uuid[])
returns text language sql stable security definer set search_path='' as $$
  select r.name from private.share_offers r
  join private.share_handles h on h.merchant_id=r.merchant_id
  where r.merchant_id=p_merchant and h.handle=p_handle
    and h.user_id is distinct from auth.uid()
    and r.product_id=any(p_products) and cardinality(p_products)<=100
  order by r.product_id limit 1
$$;
revoke all on function public.share_gift(uuid,text,uuid[]) from public;
grant execute on function public.share_gift(uuid,text,uuid[]) to anon,authenticated;

-- Existing order RPC persists notes before inserting its lines. Defer until
-- all prices and discounts are final. A failed check rolls back the order.
create function private.apply_share_gift() returns trigger
language plpgsql security definer set search_path='' as $$
declare
  o public.orders%rowtype;
  h text:=substring(new.notes from '^Share & Earn @([A-Z][A-Z0-9_]{2,17})$');
  offer record;
begin
  select * into strict o from public.orders where id=new.id;
  if o.source is distinct from 'online_store' or coalesce(o.discount_amount,0)<>0
     or o.discount_code_id is not null or exists (
       select from public.order_items where order_id=o.id and quiz_award_id is not null
     ) or not exists (
       select from private.share_handles a join public.customers c
       on c.id=a.customer_id and c.merchant_id=a.merchant_id and c.user_id=a.user_id and c.deleted_at is null
       where a.handle=h and a.merchant_id=o.merchant_id
         and a.user_id is distinct from auth.uid() and c.id is distinct from o.customer_id
         and lower(trim(c.email)) is distinct from lower(trim(o.customer_email))
         and (nullif(c.phone,'') is null or right(regexp_replace(c.phone,'\D','','g'),10)
           is distinct from right(regexp_replace(o.customer_phone,'\D','','g'),10))
     ) then raise exception 'discount_code_not_eligible'; end if;

  select r.*,least(i.price,o.subtotal)-case when i.variant_id is null then r.product_cost
      when v.cost_price>0 then v.cost_price end-r.gift_cost-r.direct_cost as margin
    into offer from public.order_items i
    join private.share_offers r on r.merchant_id=o.merchant_id and r.product_id=i.product_id
    left join public.product_variants v on v.id=i.variant_id and v.product_id=i.product_id
      and v.merchant_id=o.merchant_id
    where i.order_id=o.id
    order by i.product_id,i.price,i.id limit 1;
  if not found or offer.margin is null or offer.margin<offer.minimum_profit then
    raise exception 'discount_code_not_eligible';
  end if;
  insert into private.share_commissions(order_id,merchant_id,handle,gift_id,profit,rate)
    values(o.id,o.merchant_id,h,offer.gift_id,offer.margin,offer.rate);
  insert into public.order_items(order_id,product_id,name,quantity,price,cost_price)
    values(o.id,offer.gift_id,offer.name || ' (gift from @' || h || ')',1,0,offer.gift_cost);
  return null;
end $$;
revoke all on function private.apply_share_gift() from public,anon,authenticated;
create constraint trigger share_earn_order after insert on public.orders
deferrable initially deferred for each row
when (new.source='online_store' and new.notes like 'Share & Earn @%') execute function private.apply_share_gift();

-- Re-evaluate on reads and immediately before manual settlement. No release job.
create view private.share_status as
select s.*,o.order_number,o.payment_status in ('paid','partially_refunded') as eligible_payment,
  case when s.paid_reference is not null then 'paid'
       when o.cancelled_at is not null or o.payment_status in ('refunded','cancelled','failed','reversed')
         or o.shipping_status in ('cancelled','returned','canceled') or f.refund>=s.profit then 'reversed'
       when f.frozen or o.payment_status is null or o.payment_status not in ('paid','partially_refunded')
         or (o.payment_status='partially_refunded' and f.refund=0) then 'held'
       when o.shipping_status is distinct from 'delivered' or o.delivered_at is null
         or o.delivered_at+interval '14 days'>now() then 'pending'
       when s.requested_at is not null then 'requested' else 'available' end as state,
  coalesce(s.paid_amount,round(greatest(0,s.profit-f.refund)*s.rate,2)) as amount
from private.share_commissions s join public.orders o on o.id=s.order_id and o.merchant_id=s.merchant_id
cross join lateral (
  select coalesce(sum(refund_amount) filter(where status in ('refunded','completed')),0) refund,
    bool_or(status in ('pending','approved') or (status='refunded' and coalesce(refund_amount,0)<=0)) frozen
  from public.return_requests where order_id=o.id and merchant_id=o.merchant_id
) f;
revoke all on private.share_status from public,anon,authenticated;

create function public.share_account(p_merchant uuid,p_action text default 'read',p_handle text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  c uuid;
  h text:=upper(trim(p_handle));
  result jsonb;
begin
  select id into c from public.customers where merchant_id=p_merchant and user_id=auth.uid() and deleted_at is null;
  if c is null then return null; end if;
  if p_action='claim' then
    if not exists (select from private.share_offers where merchant_id=p_merchant)
       or h is null or h !~ '^[A-Z][A-Z0-9_]{2,17}$'
       or h ~ '^(ADMIN|OGABASSEY|BACI|SUPPORT|OFFICIAL|REFUND|STAFF|SYSTEM)' then
      raise exception 'unavailable_handle';
    end if;
    insert into private.share_handles values(p_merchant,c,auth.uid(),h)
      on conflict do nothing;
    if not found then raise exception 'unavailable_handle'; end if;
  end if;
  select handle into h from private.share_handles where merchant_id=p_merchant
    and user_id=auth.uid() and customer_id=c for update;
  if h is null and not exists(select from private.share_offers where merchant_id=p_merchant)
    then return null; end if;
  if p_action='request' then
    if (select coalesce(sum(amount),0) from private.share_status
      where merchant_id=p_merchant and handle=h and state='available') < 5000 then
      raise exception 'commission_minimum';
    end if;
    update private.share_commissions s set requested_at=now()
    from private.share_status v where s.order_id=v.order_id and v.merchant_id=p_merchant
      and v.handle=h and v.state='available' and s.requested_at is null;
  end if;
  select jsonb_build_object('handle',h,
    'gifts',count(*) filter(where state in ('pending','available','requested','paid')),
    'held',coalesce(sum(amount) filter(where state='held' and eligible_payment),0),
    'pending',coalesce(sum(amount) filter(where state='pending'),0),
    'available',coalesce(sum(amount) filter(where state='available'),0),
    'requested',coalesce(sum(amount) filter(where state='requested'),0),
    'paid',coalesce(sum(amount) filter(where state='paid'),0))
    into result from private.share_status where merchant_id=p_merchant and handle=h;
  return result;
end $$;
revoke all on function public.share_account(uuid,text,text) from public,anon;
grant execute on function public.share_account(uuid,text,text) to authenticated;

-- Customers can open a review only for their own paid order. Staff retain
-- control of the refund amount and the actual payment reversal.
create function public.request_order_refund(p_merchant uuid,p_order text,p_reason text)
returns boolean language plpgsql security definer set search_path='' as $$
declare
  target uuid;
begin
  select o.id into target from public.orders o
  join public.customers c on c.id=o.customer_id and c.merchant_id=o.merchant_id
  join public.merchants m on m.id=o.merchant_id
  where o.merchant_id=p_merchant and m.slug='ogabassey'
    and c.user_id=auth.uid() and c.deleted_at is null
    and o.order_number=trim(p_order) and o.payment_status in ('paid','partially_refunded')
    and o.cancelled_at is null for update of o;
  if target is null then return false; end if;
  if not exists(select from public.return_requests where order_id=target and status in ('pending','approved')) then
    insert into public.return_requests(order_id,merchant_id,reason,status)
    values(target,p_merchant,p_reason,'pending');
  end if;
  return true;
end $$;
revoke all on function public.request_order_refund(uuid,text,text) from public,anon;
grant execute on function public.request_order_refund(uuid,text,text) to authenticated;
