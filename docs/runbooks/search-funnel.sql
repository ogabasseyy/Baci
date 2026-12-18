-- Bind $1 to one merchant UUID. Run with the reporting user's existing access.
-- Result page views include pagination. Search submissions and autocomplete
-- are separate metrics. Browser observations are directional, never proof of sale.
WITH observations AS (
  SELECT merchant_id, event_id, event_type, coalesce(event_timestamp,created_at) AS occurred_at,
         lower(event_data->>'search_term') AS term,
         event_data->>'product_id' AS product,
         event_data->>'session_id' AS session_key,
         event_data->>'results_count' AS results
  FROM public.analytics_events
  WHERE merchant_id = $1::uuid AND coalesce(event_timestamp,created_at) >= now() - interval '30 days'
    AND event_type IN ('search_results','search_result_click','add_to_cart')
    AND nullif(event_data->>'session_id','') IS NOT NULL
), clicks AS (
  SELECT c.*, lead(occurred_at) OVER (
    PARTITION BY merchant_id, session_key, product ORDER BY occurred_at,event_id
  ) AS next_click
  FROM observations c WHERE event_type='search_result_click'
), funnel AS (
  SELECT c.term,c.session_key,c.event_id,
    EXISTS (SELECT 1 FROM observations a WHERE a.event_type='add_to_cart'
      AND a.merchant_id=c.merchant_id AND a.session_key=c.session_key
      AND a.product=c.product AND a.occurred_at>=c.occurred_at
      AND a.occurred_at<least(c.next_click,c.occurred_at+interval '30 minutes')) AS added,
    o.id AS paid_order
  FROM clicks c LEFT JOIN public.orders o
    ON o.merchant_id=c.merchant_id AND o.ad_tracking->>'searchClickId'=c.event_id
    AND o.ad_tracking->>'analyticsConsent'='true'
    AND o.payment_status='paid' AND o.cancelled_at IS NULL
    AND o.shipping_status IS DISTINCT FROM 'cancelled'
    AND o.created_at BETWEEN c.occurred_at AND c.occurred_at+interval '30 minutes'
    AND EXISTS (SELECT 1 FROM public.order_items i
                WHERE i.order_id=o.id AND i.product_id::text=c.product)
), views AS (
  SELECT term,count(*) AS result_views,count(distinct session_key) AS sessions,
    count(*) FILTER (WHERE results='0') AS empty_views
  FROM observations WHERE event_type='search_results' AND term IS NOT NULL
  GROUP BY term
)
SELECT v.term,v.result_views,v.sessions,v.empty_views,
 count(distinct f.event_id) AS clicks,
 count(distinct f.event_id) FILTER (WHERE f.added) AS clicks_with_cart_add,
 count(distinct f.paid_order) AS paid_orders
FROM views v LEFT JOIN funnel f ON v.term=f.term
GROUP BY v.term,v.result_views,v.sessions,v.empty_views
ORDER BY v.result_views DESC;
