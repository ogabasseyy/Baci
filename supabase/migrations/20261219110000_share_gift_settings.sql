-- Orders already snapshot the qualifying profit and rate at checkout.
alter table private.share_gifts alter column gift_id drop not null, drop constraint share_gifts_rate_check,
  add constraint share_gifts_rate_check check (rate > 0 and rate <= 1);

create function public.share_gift_settings(
  p_product uuid, p_action text default 'read', p_gift uuid default null,
  p_percent numeric default 10, p_minimum numeric default 1, p_search text default ''
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  m uuid;
  cfg private.share_gifts%rowtype;
  options jsonb;
begin
  select p.merchant_id into m from public.products p
    join public.merchants s on s.id=p.merchant_id and s.slug='ogabassey'
    where p.id=p_product;
  if m is null or auth.uid() is null or
     public.check_staff_permission(auth.uid(),m,'products','edit') is not true then
    raise insufficient_privilege;
  end if;

  if p_action='disable' then
    -- A null gift leaves the offer out of the checkout join and preserves direct costs.
    update private.share_gifts set gift_id=null where merchant_id=m and product_id=p_product;
  elsif p_action='save' then
    if p_percent is null or p_percent not between 0.01 and 100 or round(p_percent,2)<>p_percent
       or p_minimum is null or p_minimum not between 0.01 and 999999999999.99
       or round(p_minimum,2)<>p_minimum or not exists (
         select from public.products g where g.merchant_id=m and g.id=p_gift and g.id<>p_product
          and g.status='active' and g.manage_stock is not true
          and g.has_variants is not true and g.cost_price>0
       ) then raise invalid_parameter_value; end if;
    insert into private.share_gifts(merchant_id,product_id,gift_id,rate,minimum_profit,direct_cost)
      values(m,p_product,p_gift,p_percent/100,p_minimum,0)
      on conflict(merchant_id,product_id) do update set gift_id=excluded.gift_id,
        rate=excluded.rate,minimum_profit=excluded.minimum_profit;
  elsif p_action is distinct from 'read' then
    raise invalid_parameter_value;
  end if;

  select * into cfg from private.share_gifts where merchant_id=m and product_id=p_product;
  select jsonb_agg(t) into options from (
    select g.id,g.name from public.products g where g.merchant_id=m and g.id<>p_product
      and g.status='active' and g.manage_stock is not true
      and g.has_variants is not true and g.cost_price>0
      and strpos(lower(g.name),lower(left(coalesce(p_search,''),100)))>0
    order by g.name,g.id limit 20
  ) t;
  return jsonb_build_object('percent',coalesce(cfg.rate*100,10),
    'minimum',coalesce(cfg.minimum_profit,1),'gift',
    (select jsonb_build_object('id',id,'name',name) from public.products
      where id=cfg.gift_id and merchant_id=m),'options',coalesce(options,'[]'::jsonb));
end $$;
revoke all on function public.share_gift_settings(uuid,text,uuid,numeric,numeric,text) from public,anon;
grant execute on function public.share_gift_settings(uuid,text,uuid,numeric,numeric,text) to authenticated;
