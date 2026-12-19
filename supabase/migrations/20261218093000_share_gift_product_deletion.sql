-- Remove obsolete offers on either product deletion. Awarded commissions
-- retain the order, profit, rate and settlement even after catalog cleanup.
alter table private.share_gifts
  drop constraint share_gifts_product_id_fkey,
  drop constraint share_gifts_gift_id_fkey,
  add constraint share_gifts_product_id_fkey foreign key(product_id)
    references public.products(id) on delete cascade,
  add constraint share_gifts_gift_id_fkey foreign key(gift_id)
    references public.products(id) on delete cascade;

alter table private.share_commissions
  alter column gift_id drop not null,
  drop constraint share_commissions_gift_id_fkey,
  add constraint share_commissions_gift_id_fkey foreign key(gift_id)
    references public.products(id) on delete set null;

create index if not exists share_gifts_by_product on private.share_gifts(product_id);
create index if not exists share_gifts_by_gift on private.share_gifts(gift_id);
create index if not exists share_commissions_by_gift on private.share_commissions(gift_id);
