-- Keep the original UUID for reconciling an in-flight bank transfer. Handles
-- stay reserved so a new account cannot inherit commissions or old links.
-- As in apply_share_gift, only a live customer can offer a gift.
alter table private.share_handles drop constraint share_handles_customer_id_fkey;

create or replace function public.share_gift(p_merchant uuid,p_handle text,p_products uuid[])
returns text language sql stable security definer set search_path='' as $$
  select r.name from private.share_offers r
  join private.share_handles h on h.merchant_id=r.merchant_id
  join public.customers c on c.id=h.customer_id and c.user_id=h.user_id
    and c.merchant_id=h.merchant_id and c.deleted_at is null
  where r.merchant_id=p_merchant and h.handle=p_handle
    and h.user_id is distinct from auth.uid()
    and r.product_id=any(p_products) and cardinality(p_products)<=100
  order by r.product_id limit 1
$$;

-- Neither replaying a delivery nor updating tracking should restart the hold.
-- A genuine redelivery needs a fresh clock if the previous timestamp remains.
create function private.share_delivery_time() returns trigger
language plpgsql set search_path='' as $$
begin
  if new.delivered_at is null or
    (old.shipping_status is distinct from 'delivered' and new.delivered_at=old.delivered_at)
  then new.delivered_at:=now(); end if;
  return new;
end $$;
revoke all on function private.share_delivery_time() from public,anon,authenticated;
create trigger share_delivery_time before update of shipping_status on public.orders
for each row when (new.shipping_status='delivered' and new.source='online_store'
  and new.notes like 'Share & Earn @%') execute function private.share_delivery_time();

-- Match apply_share_gift's first product and the existing POD catalog validator.
-- The deferred order constraint still checks the actual prices and final lines.
create function public.share_gift_pod_eligible(
  p_merchant uuid,p_products uuid[],p_subtotal numeric,p_currency text
) returns boolean language sql stable security definer set search_path='' as $$
  select coalesce((
    select (private.evaluate_pay_on_delivery_catalog_v1(
      p_merchant,array_append(p_products,r.gift_id),p_subtotal,p_currency
    )->>'eligible')::boolean
    from private.share_offers r
    where r.merchant_id=p_merchant and r.product_id=any(p_products)
      and cardinality(p_products) between 1 and 100
    order by r.product_id limit 1
  ),false)
$$;
revoke all on function public.share_gift_pod_eligible(uuid,uuid[],numeric,text) from public;
grant execute on function public.share_gift_pod_eligible(uuid,uuid[],numeric,text) to anon,authenticated;
