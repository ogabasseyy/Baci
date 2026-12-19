-- Require explicit zero for a repair. Missing or negative amounts cannot
-- release commissions or inflate profit. Exclude fractions rounding to zero
-- so one such line cannot block approval of an otherwise payable batch.
create or replace view private.share_status as
select s.*,o.order_number,o.payment_status in ('paid','partially_refunded') as eligible_payment,
  case when s.paid_reference is not null then 'paid'
       when o.cancelled_at is not null or o.payment_status in ('refunded','cancelled','failed','reversed')
         or o.shipping_status in ('cancelled','returned','canceled') or round(greatest(0,s.profit-f.refund)*s.rate,2)=0 then 'reversed'
       when f.frozen or o.payment_status is null or o.payment_status not in ('paid','partially_refunded')
         or (o.payment_status='partially_refunded' and f.refund=0) then 'held'
       when o.shipping_status is distinct from 'delivered' or o.delivered_at is null
         or o.delivered_at+interval '14 days'>now() then 'pending'
       when s.requested_at is not null then 'requested' else 'available' end as state,
  coalesce(s.paid_amount,round(greatest(0,s.profit-f.refund)*s.rate,2)) as amount
from private.share_commissions s join public.orders o on o.id=s.order_id and o.merchant_id=s.merchant_id
cross join lateral (
  select coalesce(sum(refund_amount) filter(where status in ('refunded','completed') and refund_amount>0),0) refund,
    bool_or(status in ('pending','approved')
      or (status='refunded' and coalesce(refund_amount,0)<=0)
      or (status='completed' and (refund_amount is null or refund_amount<0))) frozen
  from public.return_requests where order_id=o.id and merchant_id=o.merchant_id
) f;
revoke all on private.share_status from public,anon,authenticated;
